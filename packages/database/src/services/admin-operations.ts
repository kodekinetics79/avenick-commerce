import { AuditAction, Prisma, type OrderStatus, type PaymentStatus, type ProductStatus, type ShipmentStatus } from "@prisma/client";
import { log } from "@avenick/observability";
import { db } from "../index";
import { shipmentFulfillmentRank, ShipmentFulfillmentRequiredError } from "./shipment-fulfillment-guard";
import {
  inventoryStockIdentityWhere,
  lockInventoryStockRows,
  lockProductCommercialRows,
  requireCurrentAdminActor,
} from "./checkout-invariants";
import { generateProductIssues, refreshProductHealth } from "./listing-health";
import { notifyUser } from "./notifications";
import { capturedAmount, recoverSellerRefund } from "./refund-recovery";
import { reconcileCreditNotes } from "./zatca-issuance";
import { sendIssued } from "./zatca-submission";

// Admin operational mutations: product suppress/restore, category taxonomy,
// order overrides and stock adjustments. Every writer here re-resolves admin
// authority inside its own transaction, takes the same fences the seller and
// checkout paths take, and compare-and-sets the row it decided on so a page
// that went stale between render and click is told to reload instead of
// silently applying a decision to a row that has since moved.

type Tx = Prisma.TransactionClient;

/**
 * A refusal the operator can act on. Its message is authored for humans and
 * contains no internals, so the UI may show it verbatim. Anything else thrown
 * out of this module is an infrastructure failure and must be reported
 * generically (see describeAdminFailure).
 */
export class AdminOperationError extends Error {
  readonly field?: string;
  constructor(message: string, field?: string) {
    super(message);
    this.name = "AdminOperationError";
    this.field = field;
  }
}

/** Slug collision on Category. Reported against the slug field. */
export class CategorySlugTakenError extends AdminOperationError {
  constructor(slug: string) {
    super(`The slug "${slug}" is already used by another category`, "slug");
    this.name = "CategorySlugTakenError";
  }
}

function isPrismaFailure(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError ||
    error instanceof Prisma.PrismaClientUnknownRequestError ||
    error instanceof Prisma.PrismaClientValidationError ||
    error instanceof Prisma.PrismaClientInitializationError ||
    error instanceof Prisma.PrismaClientRustPanicError
  );
}

function isUniqueViolation(error: unknown): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

/**
 * Map a failure onto the line the operator sees. Refusals authored here and
 * by the actor/lock helpers are shown as written; database and driver errors
 * are never surfaced (they carry query text and ids) and fall back to the
 * caller's generic message. Callers log the original before calling this.
 */
export function describeAdminFailure(error: unknown, fallback: string): string {
  if (error instanceof AdminOperationError) return error.message;
  if (error instanceof Error && !isPrismaFailure(error) && error.message.trim()) return error.message;
  return fallback;
}

const STATUS_LABEL: Record<string, string> = {
  DRAFT: "draft",
  PENDING_REVIEW: "pending review",
  ACTIVE: "active",
  SUPPRESSED: "suppressed",
  SUSPENDED: "suspended",
  REJECTED: "rejected",
  INACTIVE: "paused",
};

function humanStatus(status: string): string {
  return STATUS_LABEL[status] ?? status.toLowerCase().replace(/_/g, " ");
}

// ─── PRODUCT SUPPRESS / RESTORE ───────────────────────────────────────────────

/** Only a listing the seller controls (live or paused) can be taken over by the platform. */
const SUPPRESSIBLE: ProductStatus[] = ["ACTIVE", "INACTIVE"];

/**
 * Platform-side takedown. SUPPRESSED is owned by the platform: the seller's
 * bulk status action treats it as PLATFORM_SUPPRESSED and refuses to leave it,
 * so the only way back is restoreProduct below. The reason is written as an
 * open ProductIssue of type SUPPRESSED — the seller's "Fix Your Products"
 * queue already knows that type — and into the audit row.
 */
export async function suppressProduct(input: {
  productId: string;
  actorId: string;
  reason: string;
  /** Deterministic seam after the product commercial lock is held. */
  afterProductLock?: () => Promise<void>;
}) {
  const reason = input.reason.trim();
  if (!reason) throw new AdminOperationError("A suppression reason is required", "reason");

  return db.$transaction(async (tx) => {
    await requireCurrentAdminActor(tx, input.actorId);
    await lockProductCommercialRows(tx, [input.productId]);
    await input.afterProductLock?.();

    const current = await tx.product.findFirst({
      where: { id: input.productId, deletedAt: null },
      select: { status: true, sellerId: true },
    });
    if (!current) throw new AdminOperationError("Product not found");
    if (!SUPPRESSIBLE.includes(current.status)) {
      throw new AdminOperationError(`Only active or paused listings can be suppressed (this one is ${humanStatus(current.status)})`);
    }

    // Compare-and-set on the exact status read above so the audit row's
    // `before` is the status that was actually replaced.
    const { count } = await tx.product.updateMany({
      where: { id: input.productId, status: current.status, deletedAt: null },
      data: { status: "SUPPRESSED" },
    });
    if (count !== 1) throw new AdminOperationError("Product changed, reload");

    // Exactly one open suppression reason per product: supersede any stale
    // open row before writing the current one.
    await tx.productIssue.updateMany({
      where: { productId: input.productId, issueType: "SUPPRESSED", resolvedAt: null },
      data: { resolvedAt: new Date() },
    });
    await tx.productIssue.create({
      data: { productId: input.productId, issueType: "SUPPRESSED", severity: "ERROR", message: reason },
    });
    await tx.auditLog.create({
      data: {
        actorId: input.actorId,
        sellerId: current.sellerId,
        entityType: "Product",
        entityId: input.productId,
        action: AuditAction.STATUS_CHANGE,
        before: { status: current.status },
        after: { status: "SUPPRESSED", reason, source: "ADMIN_SUPPRESS" },
      },
    });
    return { previousStatus: current.status, status: "SUPPRESSED" as const };
  });
}

/**
 * Lift a suppression. The listing goes back to where it was before the
 * platform took it: a seller-paused (INACTIVE) listing stays paused. A listing
 * with no standing approval (no publishedAt) becomes DRAFT, paused or not — a
 * restore must never be the event that makes an unreviewed product live, and
 * the seller can switch INACTIVE back to ACTIVE without a review.
 */
export async function restoreProduct(input: { productId: string; actorId: string }) {
  return db.$transaction(async (tx) => {
    await requireCurrentAdminActor(tx, input.actorId);
    await lockProductCommercialRows(tx, [input.productId]);

    const current = await tx.product.findFirst({
      where: { id: input.productId, deletedAt: null },
      select: { status: true, sellerId: true, publishedAt: true },
    });
    if (!current) throw new AdminOperationError("Product not found");
    if (current.status !== "SUPPRESSED") {
      throw new AdminOperationError(`Only suppressed listings can be restored (this one is ${humanStatus(current.status)})`);
    }

    const suppression = await tx.auditLog.findFirst({
      where: {
        entityType: "Product",
        entityId: input.productId,
        action: AuditAction.STATUS_CHANGE,
        after: { path: ["status"], equals: "SUPPRESSED" },
      },
      orderBy: { createdAt: "desc" },
      select: { before: true },
    });
    const previous = (suppression?.before as { status?: string } | null)?.status;
    const to: ProductStatus = !current.publishedAt ? "DRAFT" : previous === "INACTIVE" ? "INACTIVE" : "ACTIVE";

    const { count } = await tx.product.updateMany({
      where: { id: input.productId, status: "SUPPRESSED", deletedAt: null },
      data: { status: to },
    });
    if (count !== 1) throw new AdminOperationError("Product changed, reload");

    await tx.productIssue.updateMany({
      where: { productId: input.productId, issueType: "SUPPRESSED", resolvedAt: null },
      data: { resolvedAt: new Date() },
    });
    await tx.auditLog.create({
      data: {
        actorId: input.actorId,
        sellerId: current.sellerId,
        entityType: "Product",
        entityId: input.productId,
        action: AuditAction.STATUS_CHANGE,
        before: { status: "SUPPRESSED" },
        after: { status: to, source: "ADMIN_RESTORE" },
      },
    });
    return { status: to };
  });
}

// ─── CATEGORIES ───────────────────────────────────────────────────────────────

export interface CategoryInput {
  nameEn: string;
  nameAr: string;
  slug: string;
  parentId: string | null;
  sortOrder: number;
  isActive: boolean;
}

/**
 * The whole taxonomy is one small tree edited by a handful of people, so one
 * fence for every write is cheaper than reasoning about which ancestors two
 * concurrent edits could each re-parent into a cycle.
 */
async function lockCategoryTree(tx: Pick<Tx, "$executeRaw">): Promise<void> {
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${"category-tree"}))`);
}

/** Walk up from the proposed parent; reaching the category itself means a cycle. */
async function assertNoCycle(tx: Tx, categoryId: string | null, parentId: string | null): Promise<void> {
  if (!parentId) return;
  if (categoryId && parentId === categoryId) throw new AdminOperationError("A category cannot be its own parent", "parentId");
  const seen = new Set<string>();
  let cursor: string | null = parentId;
  while (cursor) {
    if (seen.has(cursor)) throw new AdminOperationError("The category tree already contains a cycle above the chosen parent", "parentId");
    seen.add(cursor);
    const node: { parentId: string | null } | null = await tx.category.findUnique({ where: { id: cursor }, select: { parentId: true } });
    if (!node) throw new AdminOperationError("The chosen parent category does not exist", "parentId");
    if (categoryId && node.parentId === categoryId) {
      throw new AdminOperationError("The chosen parent is a descendant of this category", "parentId");
    }
    cursor = node.parentId;
  }
}

/** Ids of the category and every descendant (breadth-first). */
async function subtreeIds(tx: Tx, rootId: string): Promise<string[]> {
  const ids = [rootId];
  let frontier = [rootId];
  while (frontier.length > 0) {
    const children = await tx.category.findMany({ where: { parentId: { in: frontier } }, select: { id: true } });
    frontier = children.map((child) => child.id).filter((id) => !ids.includes(id));
    ids.push(...frontier);
  }
  return ids;
}

async function withSlugCollision<T>(slug: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    // P2002 aborts the Postgres transaction, so it is translated here, after
    // the transaction has unwound, rather than inside the callback.
    if (isUniqueViolation(error)) throw new CategorySlugTakenError(slug);
    throw error;
  }
}

export async function createCategory(input: CategoryInput & { actorId: string }) {
  return withSlugCollision(input.slug, () =>
    db.$transaction(async (tx) => {
      await requireCurrentAdminActor(tx, input.actorId);
      await lockCategoryTree(tx);
      await assertNoCycle(tx, null, input.parentId);
      const category = await tx.category.create({
        data: {
          nameEn: input.nameEn,
          nameAr: input.nameAr,
          slug: input.slug,
          parentId: input.parentId,
          sortOrder: input.sortOrder,
          isActive: input.isActive,
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: input.actorId,
          entityType: "Category",
          entityId: category.id,
          action: AuditAction.CREATE,
          after: {
            nameEn: category.nameEn,
            nameAr: category.nameAr,
            slug: category.slug,
            parentId: category.parentId,
            sortOrder: category.sortOrder,
            isActive: category.isActive,
          },
        },
      });
      return category;
    }),
  );
}

export async function updateCategory(input: CategoryInput & { categoryId: string; actorId: string }) {
  return withSlugCollision(input.slug, () =>
    db.$transaction(async (tx) => {
      await requireCurrentAdminActor(tx, input.actorId);
      await lockCategoryTree(tx);
      const current = await tx.category.findUnique({ where: { id: input.categoryId } });
      if (!current) throw new AdminOperationError("Category not found");
      await assertNoCycle(tx, input.categoryId, input.parentId);

      if (current.isActive && !input.isActive) {
        // Deactivation hides the whole subtree from customer navigation, so
        // live products anywhere under it would silently lose their shelf.
        const ids = await subtreeIds(tx, input.categoryId);
        const live = await tx.product.count({ where: { categoryId: { in: ids }, status: "ACTIVE", deletedAt: null } });
        if (live > 0) {
          throw new AdminOperationError(
            `Cannot deactivate: ${live} active product${live === 1 ? "" : "s"} still ${live === 1 ? "lives" : "live"} in this category or its subcategories. Move or pause them first.`,
            "isActive",
          );
        }
      }

      const category = await tx.category.update({
        where: { id: input.categoryId },
        data: {
          nameEn: input.nameEn,
          nameAr: input.nameAr,
          slug: input.slug,
          parentId: input.parentId,
          sortOrder: input.sortOrder,
          isActive: input.isActive,
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: input.actorId,
          entityType: "Category",
          entityId: category.id,
          action: AuditAction.UPDATE,
          before: {
            nameEn: current.nameEn,
            nameAr: current.nameAr,
            slug: current.slug,
            parentId: current.parentId,
            sortOrder: current.sortOrder,
            isActive: current.isActive,
          },
          after: {
            nameEn: category.nameEn,
            nameAr: category.nameAr,
            slug: category.slug,
            parentId: category.parentId,
            sortOrder: category.sortOrder,
            isActive: category.isActive,
          },
        },
      });
      return category;
    }),
  );
}

// ─── ORDER OVERRIDES ──────────────────────────────────────────────────────────

/** Same chain and ranking as advanceSellerOrderItems in seller-fulfillment.ts. */
const FULFILMENT_CHAIN: OrderStatus[] = ["CONFIRMED", "PROCESSING", "SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"];
const CHAIN_RANK = new Map(FULFILMENT_CHAIN.map((status, index) => [status, index]));
const SHIPPED_STATES: OrderStatus[] = ["SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"];

function chainRank(status: OrderStatus): number {
  return CHAIN_RANK.get(status) ?? -1;
}

export type AdminAdvanceTarget = Extract<OrderStatus, "PROCESSING" | "SHIPPED" | "OUT_FOR_DELIVERY" | "DELIVERED">;
export const ADMIN_ADVANCE_TARGETS: AdminAdvanceTarget[] = ["PROCESSING", "SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"];

// ─── ORDER CLOSING (shared by cancel, cancel-and-refund and expiry) ───────────

/** Give back the reserved units of lines that never shipped. */
async function releaseReservations(
  tx: Tx,
  lines: ReservedLine[],
  orderNumber: string,
  actorId: string | null,
): Promise<{ releasedUnits: number; shortfall: Array<{ sku: string; units: number }> }> {
  let releasedUnits = 0;
  const shortfall: Array<{ sku: string; units: number }> = [];
  if (lines.length === 0) return { releasedUnits, shortfall };
  const fenced = await tx.inventoryStock.findMany({
    where: { OR: lines.map((line) => inventoryStockIdentityWhere(line.productId, line.variantId)) },
    select: { id: true },
  });
  await lockInventoryStockRows(tx, fenced.map((row) => row.id));

  for (const line of lines) {
    let remaining = line.quantity;
    const rows = await tx.inventoryStock.findMany({
      where: inventoryStockIdentityWhere(line.productId, line.variantId),
      orderBy: { updatedAt: "asc" },
    });
    for (const stock of rows) {
      if (remaining <= 0) break;
      const give = Math.min(remaining, stock.reservedQty);
      if (give <= 0) continue;
      const { count } = await tx.inventoryStock.updateMany({
        where: { id: stock.id, qty: stock.qty, reservedQty: stock.reservedQty },
        data: { reservedQty: { decrement: give } },
      });
      if (count !== 1) continue;
      await tx.inventoryMovement.create({
        data: {
          stockId: stock.id,
          type: "RELEASE",
          qty: give,
          reference: orderNumber,
          notes: `Order cancelled — reservation released for ${line.sku}`,
          createdBy: actorId,
        },
      });
      remaining -= give;
      releasedUnits += give;
    }
    if (remaining > 0) shortfall.push({ sku: line.sku, units: remaining });
  }
  return { releasedUnits, shortfall };
}

/**
 * Cancel an order that the caller has already decided may be cancelled: release
 * stock, cancel unshipped lines, move the order, give back promotion uses and
 * write history and audit. `actorId` is null for the scheduled expiry.
 */
async function closeOrder(
  tx: Tx,
  order: {
    id: string;
    orderNumber: string;
    status: OrderStatus;
    paymentStatus: PaymentStatus;
    purchaseOrderId: string | null;
  },
  input: {
    actorId: string | null;
    reason: string;
    source: "ADMIN_CANCEL" | "ADMIN_CANCEL_AND_REFUND" | "BANK_TRANSFER_EXPIRY";
    releaseLines: ReservedLine[];
    paymentStatus?: PaymentStatus;
    evidence?: Prisma.InputJsonObject;
  },
) {
  const { releasedUnits, shortfall } = await releaseReservations(tx, input.releaseLines, order.orderNumber, input.actorId);

  await tx.orderItem.updateMany({
    where: { orderId: order.id, status: { notIn: SHIPPED_STATES } },
    data: { status: "CANCELLED" },
  });
  const { count } = await tx.order.updateMany({
    where: { id: order.id, status: order.status, paymentStatus: order.paymentStatus },
    data: { status: "CANCELLED", ...(input.paymentStatus ? { paymentStatus: input.paymentStatus } : {}) },
  });
  if (count !== 1) throw new AdminOperationError("Order changed, reload");

  // Usage limits and campaign budgets are counted straight from these rows
  // (there is no counter beside them), so releasing the use means removing
  // them. The audit row below keeps what was removed.
  const redemptions = await tx.promotionRedemption.findMany({
    where: { orderId: order.id },
    select: { promotionId: true, couponId: true, discountAmount: true, currency: true },
  });
  await tx.promotionRedemption.deleteMany({ where: { orderId: order.id } });

  await tx.orderStatusHistory.create({
    data: { orderId: order.id, status: "CANCELLED", message: input.reason, actorId: input.actorId },
  });
  await tx.auditLog.create({
    data: {
      actorId: input.actorId,
      entityType: "Order",
      entityId: order.id,
      action: AuditAction.STATUS_CHANGE,
      before: { status: order.status, paymentStatus: order.paymentStatus, purchaseOrderId: order.purchaseOrderId },
      after: {
        status: "CANCELLED",
        reason: input.reason,
        source: input.source,
        releasedUnits,
        releaseShortfall: shortfall,
        releasedRedemptions: redemptions.map((row) => ({ ...row, discountAmount: row.discountAmount.toFixed(2) })),
        ...input.evidence,
      },
    },
  });
  return { releasedUnits, shortfall };
}

/**
 * Cancel the governed purchase order behind a cancelled order. Re-placement and
 * finalisation both refuse a CANCELLED purchase order, and spend views count
 * only approved or ordered ones, so it cannot be placed again or stay committed.
 */
async function cancelPurchaseOrderFor(
  tx: Tx,
  order: { id: string; purchaseOrderId: string | null },
  input: { actorId: string | null; reason: string; source: string },
): Promise<void> {
  const purchaseOrderId = order.purchaseOrderId;
  if (!purchaseOrderId) return;
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`purchase-order:${purchaseOrderId}`}))`);
  const po = await tx.purchaseOrder.findUnique({
    where: { id: purchaseOrderId },
    select: { status: true, companyId: true },
  });
  if (!po || po.status === "CANCELLED") return;
  const otherOpenOrders = await tx.order.count({
    where: { purchaseOrderId, id: { not: order.id }, status: { not: "CANCELLED" } },
  });
  if (otherOpenOrders > 0) return;
  if (po.status !== "PLACING" && po.status !== "ORDERED") {
    throw new AdminOperationError(`The purchase order behind this order is ${humanStatus(po.status)}; it cannot be cancelled with it`);
  }
  const { count } = await tx.purchaseOrder.updateMany({
    where: { id: purchaseOrderId, status: po.status },
    data: { status: "CANCELLED" },
  });
  if (count !== 1) throw new AdminOperationError("Purchase order changed, reload");
  await tx.auditLog.create({
    data: {
      actorId: input.actorId,
      companyId: po.companyId,
      entityType: "PurchaseOrder",
      entityId: purchaseOrderId,
      action: AuditAction.STATUS_CHANGE,
      before: { status: po.status },
      after: { status: "CANCELLED", orderId: order.id, reason: input.reason, source: input.source },
    },
  });
}

/** Statuses an operator may cancel outright: nothing has been paid or picked. */
export const ADMIN_CANCELLABLE: OrderStatus[] = ["PENDING_PAYMENT", "PAYMENT_CONFIRMED"];

const ORDER_LABEL: Record<OrderStatus, string> = {
  PENDING_PAYMENT: "pending payment",
  PAYMENT_CONFIRMED: "payment confirmed",
  CONFIRMED: "confirmed",
  PROCESSING: "processing",
  SHIPPED: "shipped",
  OUT_FOR_DELIVERY: "out for delivery",
  DELIVERED: "delivered",
  CANCELLED: "cancelled",
  REFUNDED: "refunded",
  RETURN_REQUESTED: "return requested",
  RETURNED: "returned",
};

async function lockOrderFulfillment(tx: Pick<Tx, "$executeRaw">, orderId: string): Promise<void> {
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`seller-fulfillment:${orderId}`}))`);
}

async function lockOrderPayment(tx: Pick<Tx, "$executeRaw">, orderId: string): Promise<void> {
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`order-payment:${orderId}`}))`);
}

type ReservedLine = { productId: string; variantId: string | null; sku: string; quantity: number };

/**
 * Consume reservations for lines crossing into SHIPPED. Mirrors the seller
 * path line for line: the same inventory-stock fence, the same
 * compare-and-set against the row the decision was read from, the same OUT
 * movement. An admin override that skipped this would leave every shipped
 * unit reserved forever.
 */
async function consumeReservations(tx: Tx, lines: ReservedLine[], orderNumber: string, actorId: string): Promise<void> {
  if (lines.length === 0) return;
  const fenced = await tx.inventoryStock.findMany({
    where: { OR: lines.map((line) => inventoryStockIdentityWhere(line.productId, line.variantId)) },
    select: { id: true },
  });
  await lockInventoryStockRows(tx, fenced.map((row) => row.id));

  for (const line of lines) {
    let remaining = line.quantity;
    const rows = await tx.inventoryStock.findMany({
      where: inventoryStockIdentityWhere(line.productId, line.variantId),
      orderBy: { updatedAt: "asc" },
    });
    for (const stock of rows) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, stock.reservedQty);
      if (take <= 0) continue;
      const { count } = await tx.inventoryStock.updateMany({
        where: { id: stock.id, qty: stock.qty, reservedQty: stock.reservedQty },
        data: { reservedQty: { decrement: take }, qty: { decrement: take } },
      });
      if (count !== 1) continue;
      await tx.inventoryMovement.create({
        data: {
          stockId: stock.id,
          type: "OUT",
          qty: take,
          reference: orderNumber,
          notes: `Line ${line.sku} shipped by marketplace operations — reservation consumed`,
          createdBy: actorId,
        },
      });
      remaining -= take;
    }
    if (remaining > 0) {
      throw new AdminOperationError(`Reserved inventory is incomplete for ${line.sku}; the order was not advanced`);
    }
  }
}

/**
 * Platform override of the fulfilment chain for a whole order. Takes the same
 * per-order fence as the seller path, moves every line that is behind the
 * target forward (a line another seller already delivered is never pulled
 * back), consumes reservations on the SHIPPED crossing, and derives the
 * parent status from the least-advanced line exactly as the seller path does.
 */
export async function adminAdvanceOrder(input: {
  orderId: string;
  to: AdminAdvanceTarget;
  actorId: string;
  /** Status the operator was looking at; a mismatch means the page is stale. */
  expectedFrom?: OrderStatus;
  /** Written to the customer-visible status history. */
  message?: string;
  /** Deterministic seam after the order fence is held. */
  afterOrderLock?: () => Promise<void>;
}) {
  if (!ADMIN_ADVANCE_TARGETS.includes(input.to)) throw new AdminOperationError("Unsupported order transition");
  const targetRank = chainRank(input.to);

  return db.$transaction(async (tx) => {
    await requireCurrentAdminActor(tx, input.actorId);
    await lockOrderFulfillment(tx, input.orderId);
    await input.afterOrderLock?.();

    const order = await tx.order.findUnique({ where: { id: input.orderId }, include: { items: true } });
    if (!order) throw new AdminOperationError("Order not found");
    if (input.expectedFrom && order.status !== input.expectedFrom) throw new AdminOperationError("Order changed, reload");
    const fromRank = chainRank(order.status);
    if (fromRank < 0) {
      throw new AdminOperationError(`Order is ${ORDER_LABEL[order.status]} and not in fulfilment; it cannot be marked ${ORDER_LABEL[input.to]}`);
    }
    if (targetRank <= fromRank) throw new AdminOperationError("Order changed, reload");
    // The platform override cannot release inventory the ERP has terminally
    // rejected. Cancellation remains available for cleaning up such an order.
    const erpState = await tx.orderIntegrationState.findFirst({
      where: { orderId: order.id },
      select: { tenantKey: true, system: true },
      orderBy: { updatedAt: "desc" },
    });
    if (erpState) {
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`erp-state:${erpState.tenantKey}:${order.id}:${erpState.system}`}))`);
    }
    const erpCurrent = erpState
      ? await tx.orderIntegrationState.findFirst({
          where: { tenantKey: erpState.tenantKey, orderId: order.id, system: erpState.system },
          select: { state: true },
        })
      : null;
    if (erpCurrent && erpCurrent.state !== "ACCEPTED") {
      throw new AdminOperationError(
        erpCurrent.state === "REJECTED"
          ? "Order is not eligible for fulfillment: the ERP system rejected it"
          : "Order is not eligible for fulfillment: the ERP system has not accepted it",
      );
    }
    // A returned line has finished its journey: it neither moves nor holds the order back.
    const inFlight = order.items.filter((item) => item.status !== "RETURNED");
    for (const item of inFlight) {
      if (chainRank(item.status) < 0) {
        throw new AdminOperationError(`Line ${item.sku} is ${ORDER_LABEL[item.status]} and cannot be advanced`);
      }
    }

    const behind = inFlight.filter((item) => chainRank(item.status) < targetRank);
    const shipments = await tx.shipment.findMany({ where: { orderId: order.id }, select: { sellerId: true, status: true } });
    if (shipments.some((shipment) => behind.some((item) => item.sellerId === shipment.sellerId) && targetRank > shipmentFulfillmentRank(shipment.status))) {
      throw new ShipmentFulfillmentRequiredError();
    }
    await consumeReservations(
      tx,
      behind.filter((item) => chainRank(item.status) < chainRank("SHIPPED") && targetRank >= chainRank("SHIPPED")),
      order.orderNumber,
      input.actorId,
    );

    await tx.orderItem.updateMany({
      where: { orderId: order.id, status: { in: FULFILMENT_CHAIN.slice(0, targetRank) } },
      data: { status: input.to },
    });
    const refreshed = await tx.orderItem.findMany({ where: { orderId: order.id, status: { not: "RETURNED" } }, select: { status: true } });
    const aggregate = FULFILMENT_CHAIN[Math.min(...refreshed.map((item) => chainRank(item.status)))] ?? input.to;

    // Payment confirmation writes order.status under a different fence, so
    // the parent row is compare-and-set against the status read above.
    const { count } = await tx.order.updateMany({
      where: { id: order.id, status: order.status },
      data: { status: aggregate },
    });
    if (count !== 1) throw new AdminOperationError("Order changed, reload");

    const message = input.message?.trim() || `Order marked ${ORDER_LABEL[aggregate]} by marketplace operations`;
    await tx.orderStatusHistory.create({
      data: { orderId: order.id, status: aggregate, message, actorId: input.actorId },
    });
    await tx.auditLog.create({
      data: {
        actorId: input.actorId,
        entityType: "Order",
        entityId: order.id,
        action: AuditAction.STATUS_CHANGE,
        before: { status: order.status, lineStatuses: order.items.map((item) => ({ id: item.id, sku: item.sku, status: item.status })) },
        after: { status: aggregate, lineStatus: input.to, source: "ADMIN_OVERRIDE", message },
      },
    });
    return { status: aggregate };
  });
}

/**
 * Cancel an order nothing has been paid for or picked. Later cancellations
 * need a refund, and the only refund primitive in the system is the returns
 * workflow, so paid orders are routed there rather than half-cancelled here.
 *
 * Holds the payment fence as well as the fulfilment fence: a gateway webhook
 * confirming payment for this order serialises behind the cancel, then sees
 * CANCELLED and refuses (payments.ts CLOSED_ORDER_STATUSES).
 *
 * Reservations are released the way checkout took them — per identity row,
 * compare-and-set, RELEASE movement. If the ledger holds fewer reserved units
 * than the order claims, only what exists is released and the shortfall is
 * recorded in the audit row: driving reservedQty negative to balance an
 * already-inconsistent ledger would hide the discrepancy, not fix it.
 */
export async function adminCancelOrder(input: {
  orderId: string;
  actorId: string;
  reason: string;
  expectedFrom?: OrderStatus;
  afterOrderLock?: () => Promise<void>;
}) {
  const reason = input.reason.trim();
  if (!reason) throw new AdminOperationError("A cancellation reason is required", "reason");

  return db.$transaction(async (tx) => {
    await requireCurrentAdminActor(tx, input.actorId);
    await lockOrderPayment(tx, input.orderId);
    await lockOrderFulfillment(tx, input.orderId);
    await input.afterOrderLock?.();

    const order = await tx.order.findUnique({ where: { id: input.orderId }, include: { items: true } });
    if (!order) throw new AdminOperationError("Order not found");
    if (input.expectedFrom && order.status !== input.expectedFrom) throw new AdminOperationError("Order changed, reload");
    if (!ADMIN_CANCELLABLE.includes(order.status)) {
      throw new AdminOperationError(
        order.status === "CANCELLED"
          ? "Order is already cancelled"
          : "Cancellation after payment is handled through Returns",
      );
    }
    if (order.paymentStatus !== "UNPAID" && order.paymentStatus !== "FAILED") {
      throw new AdminOperationError("A payment is recorded against this order; cancellation after payment is handled through Returns");
    }
    // A governed B2B purchase order is bound to its placed order: the PO moved
    // to ORDERED at placement, PO cancellation is only allowed before that,
    // and re-placement returns this same order. Cancelling here would strand
    // the purchase order with no way back, so refuse until a PO unwind exists.
    if (order.purchaseOrderId) {
      throw new AdminOperationError(
        "This order was placed from a governed purchase order; nothing can return that purchase order to an orderable state, so it cannot be cancelled here",
      );
    }
    // Order.paymentStatus is reconciled from payment attempts; a captured
    // attempt the order row has not caught up with is still money taken.
    const captured = await tx.payment.count({
      where: { orderId: order.id, status: { in: ["PAID", "PARTIALLY_PAID"] } },
    });
    if (captured > 0) {
      throw new AdminOperationError("A captured payment attempt exists for this order; cancellation after payment is handled through Returns");
    }

    const closed = await closeOrder(tx, order, {
      actorId: input.actorId,
      reason,
      source: "ADMIN_CANCEL",
      releaseLines: order.items,
    });
    return { status: "CANCELLED" as const, ...closed };
  });
}

// ─── CANCEL AND REFUND (paid, never delivered) ────────────────────────────────

export type CancelAndRefundBlocker = "closed" | "delivered" | "return" | "unpaid";

const BLOCKER_MESSAGE: Record<CancelAndRefundBlocker, string> = {
  closed: "Order is already cancelled or refunded",
  delivered: "Goods have been delivered; refunds after delivery are handled through Returns",
  return: "This order has a return request; refund it through Returns",
  unpaid: "There is no payment to refund on this order; cancel it instead",
};

/** Why an order cannot be cancelled and refunded, or null when it can. */
export function cancelAndRefundBlocker(order: {
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  items: Array<{ status: OrderStatus }>;
  shipments: Array<{ status: ShipmentStatus }>;
  returnRequests: unknown[];
}): CancelAndRefundBlocker | null {
  if (order.status === "CANCELLED" || order.status === "REFUNDED") return "closed";
  if (order.returnRequests.length > 0 || order.status === "RETURN_REQUESTED" || order.status === "RETURNED") return "return";
  if (
    order.status === "DELIVERED" ||
    order.items.some((item) => item.status === "DELIVERED") ||
    order.shipments.some((shipment) => shipment.status === "DELIVERED")
  ) return "delivered";
  if (order.paymentStatus !== "PAID" && order.paymentStatus !== "PARTIALLY_PAID") return "unpaid";
  return null;
}

const OPEN_SHIPMENT: ShipmentStatus[] = ["PENDING", "PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY"];

/**
 * Cancel a paid order that will not be delivered and record the money going
 * back. The bank or gateway refund has already been made by the operator; its
 * reference is the evidence, and repeating the same reference is a replay.
 * Shipped goods were consumed from stock when they left and are not restocked.
 */
export async function adminCancelAndRefundOrder(input: {
  orderId: string;
  actorId: string;
  refundReference: string;
  reason: string;
  expectedFrom?: OrderStatus;
}) {
  const reason = input.reason.trim();
  if (!reason) throw new AdminOperationError("A cancellation reason is required", "reason");
  const reference = input.refundReference.trim().replace(/\s+/g, " ");
  if (reference.length < 3 || reference.length > 120) {
    throw new AdminOperationError("A bank or gateway refund reference of 3 to 120 characters is required", "refundReference");
  }

  const result = await db.$transaction(async (tx) => {
    await requireCurrentAdminActor(tx, input.actorId);
    await lockOrderPayment(tx, input.orderId);
    await lockOrderFulfillment(tx, input.orderId);

    const order = await tx.order.findUnique({
      where: { id: input.orderId },
      include: {
        items: true,
        payments: true,
        refunds: true,
        shipments: { select: { id: true, status: true } },
        returnRequests: { select: { id: true } },
      },
    });
    if (!order) throw new AdminOperationError("Order not found");

    const recorded = order.refunds.find(
      (row) => row.returnRequestId === null && row.status === "COMPLETED" && row.gatewayRef === reference,
    );
    if (order.status === "CANCELLED" && recorded) {
      return {
        status: "CANCELLED" as const,
        replay: true,
        refundId: recorded.id,
        amount: recorded.amount.toFixed(2),
        currency: order.currency,
        releasedUnits: 0,
        shortfall: [] as Array<{ sku: string; units: number }>,
      };
    }
    if (input.expectedFrom && order.status !== input.expectedFrom) throw new AdminOperationError("Order changed, reload");
    const blocker = cancelAndRefundBlocker(order);
    if (blocker) throw new AdminOperationError(BLOCKER_MESSAGE[blocker]);

    const amount = order.refunds
      .filter((row) => row.status === "COMPLETED")
      .reduce((left, row) => left.sub(row.amount), capturedAmount(order));
    if (amount.lte(0)) throw new AdminOperationError("No captured payment is recorded against this order");
    if (await tx.refund.findUnique({ where: { gatewayRef: reference }, select: { id: true } })) {
      throw new AdminOperationError("This refund reference is already recorded against another refund", "refundReference");
    }

    // Every seller's money fence before anything about their money is read, in
    // a stable order.
    const sellerIds = [...new Set(order.items.map((item) => item.sellerId))].sort();
    for (const sellerId of sellerIds) {
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`seller-finance:${sellerId}`}))`);
    }

    const completedAt = new Date();
    // A part payment carries its share of the order's VAT.
    const vatAmount = order.total.gt(0)
      ? Prisma.Decimal.min(amount, order.vatAmount.mul(amount).div(order.total).toDecimalPlaces(2))
      : new Prisma.Decimal(0);
    const refund = await tx.refund.create({
      data: {
        orderId: order.id,
        amount,
        netAmount: amount.sub(vatAmount),
        vatAmount,
        reason,
        status: "COMPLETED",
        processedAt: completedAt,
        gatewayRef: reference,
      },
    });

    const closed = await closeOrder(tx, order, {
      actorId: input.actorId,
      reason,
      source: "ADMIN_CANCEL_AND_REFUND",
      paymentStatus: "REFUNDED",
      releaseLines: order.items.filter((item) => !SHIPPED_STATES.includes(item.status) && item.status !== "CANCELLED"),
      evidence: {
        refundId: refund.id,
        refundReference: reference,
        refundAmount: amount.toFixed(2),
        currency: order.currency,
        shippedNotRestocked: order.items
          .filter((item) => SHIPPED_STATES.includes(item.status))
          .map((item) => ({ sku: item.sku, units: item.quantity })),
      },
    });

    for (const shipment of order.shipments) {
      if (!OPEN_SHIPMENT.includes(shipment.status)) continue;
      await tx.shipment.update({ where: { id: shipment.id }, data: { status: "FAILED" } });
      await tx.shipmentEvent.create({
        data: { shipmentId: shipment.id, status: "FAILED", note: "Order cancelled and refunded before delivery" },
      });
    }

    for (const sellerId of sellerIds) {
      const commissions = await tx.commission.findMany({
        where: { orderId: order.id, sellerId },
        select: { amount: true, rate: true },
      });
      const commissionLeft = commissions.reduce((sum, row) => sum.add(row.amount), new Prisma.Decimal(0));
      if (commissionLeft.gt(0)) {
        await tx.commission.create({
          data: {
            orderId: order.id,
            sellerId,
            amount: commissionLeft.neg(),
            rate: commissions.find((row) => row.amount.gt(0))?.rate ?? 0,
            currency: order.currency,
          },
        });
      }
      // Only a seller who has this order on a payout has anything to give back;
      // a cancelled order can never be settled afterwards.
      const lines = await tx.sellerPayoutItem.findMany({
        where: { orderId: order.id, payout: { sellerId } },
        select: { amount: true, commission: true },
      });
      if (lines.length === 0) continue;
      await recoverSellerRefund(tx, {
        sellerId,
        orderId: order.id,
        refundId: refund.id,
        refundGross: Number(lines.reduce((sum, line) => sum.add(line.amount), new Prisma.Decimal(0))),
        commissionReversal: Number(lines.reduce((sum, line) => sum.add(line.commission), new Prisma.Decimal(0))),
        currency: order.currency,
        refundReference: reference,
      });
    }

    await cancelPurchaseOrderFor(tx, order, { actorId: input.actorId, reason, source: "ADMIN_CANCEL_AND_REFUND" });
    await notifyUser(tx, {
      userId: order.userId,
      type: "PAYMENT",
      titleEn: "Order cancelled and refunded",
      titleAr: "تم إلغاء الطلب ورد المبلغ",
      bodyEn: `Order ${order.orderNumber} was cancelled. A refund of ${amount.toFixed(2)} ${order.currency} was made under reference ${reference}. Reason: ${reason}`,
      bodyAr: `تم إلغاء الطلب ${order.orderNumber}. تم رد مبلغ ${amount.toFixed(2)} ${order.currency} بالمرجع ${reference}. السبب: ${reason}`,
      data: { orderId: order.id, refundId: refund.id },
    });
    return {
      status: "CANCELLED" as const,
      replay: false,
      refundId: refund.id,
      amount: amount.toFixed(2),
      currency: order.currency,
      ...closed,
    };
  });
  // After the commit: a cancelled order's issued invoices need credit notes. Neither call throws.
  await sendIssued(await reconcileCreditNotes(input.orderId));
  return result;
}

// ─── UNPAID BANK TRANSFERS ────────────────────────────────────────────────────

export { capturedAmount };

export const DEFAULT_BANK_TRANSFER_HOLD_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Days an unpaid bank-transfer order keeps its stock. `BANK_TRANSFER_HOLD_DAYS`. */
export function bankTransferHoldDays(raw: string | undefined = process.env.BANK_TRANSFER_HOLD_DAYS): number {
  const days = Number(raw);
  return Number.isInteger(days) && days > 0 ? days : DEFAULT_BANK_TRANSFER_HOLD_DAYS;
}

/** The last moment a transfer is awaited. Longer agreed company terms extend the hold. */
export function bankTransferDeadline(createdAt: Date, paymentTermsDays = 0, holdDays = bankTransferHoldDays()): Date {
  return new Date(createdAt.getTime() + Math.max(holdDays, paymentTermsDays) * DAY_MS);
}

/**
 * Cancel bank-transfer orders whose money never arrived, releasing their stock
 * and promotion uses. Only fully unpaid orders still awaiting payment: each is
 * re-checked under its payment fence, so a transfer being confirmed at the same
 * moment either wins (the order is left alone) or is refused as cancelled.
 * Run by the daily cron and worker (no actor) or by an admin from Payments.
 */
export async function expireUnpaidBankTransferOrders(
  input: { now?: Date; holdDays?: number; actorId?: string | null } = {},
) {
  const now = input.now ?? new Date();
  const holdDays = input.holdDays ?? bankTransferHoldDays();
  const actorId = input.actorId ?? null;
  if (actorId) await db.$transaction((tx) => requireCurrentAdminActor(tx, actorId));

  const overdue: Prisma.OrderWhereInput = {
    status: "PENDING_PAYMENT",
    // A failed attempt is not captured money. Older writes and gateway
    // outcomes can leave this cached flag FAILED long after the bank deadline;
    // the captured-attempt predicate below remains the authoritative refusal.
    // The order row remains the source for whether this is a bank-transfer
    // checkout at all; a payment attempt is not a substitute for that choice.
    paymentStatus: { in: ["UNPAID", "FAILED", "PARTIALLY_PAID"] },
    paymentMethod: "BANK_TRANSFER",
    createdAt: { lte: new Date(now.getTime() - holdDays * DAY_MS) },
    payments: { none: { status: { in: ["PAID", "PARTIALLY_PAID"] } } },
  };
  const candidates = await db.order.findMany({
    where: overdue,
    select: { id: true, orderNumber: true, createdAt: true, company: { select: { paymentTerms: true } } },
    orderBy: { createdAt: "asc" },
  });

  const expired: string[] = [];
  const failed: string[] = [];
  let releasedUnits = 0;
  for (const candidate of candidates) {
    const deadline = bankTransferDeadline(candidate.createdAt, candidate.company?.paymentTerms ?? 0, holdDays);
    if (deadline > now) continue;
    try {
      const closed = await db.$transaction(async (tx) => {
        if (actorId) await requireCurrentAdminActor(tx, actorId);
        await lockOrderPayment(tx, candidate.id);
        await lockOrderFulfillment(tx, candidate.id);
        const order = await tx.order.findFirst({ where: { ...overdue, id: candidate.id }, include: { items: true } });
        if (!order) return null;
        const reason = `Cancelled because the bank transfer was not received by ${deadline.toISOString().slice(0, 10)}`;
        const result = await closeOrder(tx, order, {
          actorId,
          reason,
          source: "BANK_TRANSFER_EXPIRY",
          releaseLines: order.items,
        });
        await cancelPurchaseOrderFor(tx, order, { actorId, reason, source: "BANK_TRANSFER_EXPIRY" });
        await notifyUser(tx, {
          userId: order.userId,
          type: "ORDER_UPDATE",
          titleEn: "Order cancelled: payment not received",
          titleAr: "تم إلغاء الطلب لعدم استلام الدفعة",
          bodyEn: `Order ${order.orderNumber} was cancelled because no bank transfer was received by ${deadline.toISOString().slice(0, 10)}. If you have already paid, contact support.`,
          bodyAr: `تم إلغاء الطلب ${order.orderNumber} لعدم استلام التحويل البنكي حتى ${deadline.toISOString().slice(0, 10)}. إذا كنت قد دفعت، يرجى التواصل مع الدعم.`,
          data: { orderId: order.id },
        });
        return result;
      });
      if (!closed) continue;
      expired.push(candidate.orderNumber);
      releasedUnits += closed.releasedUnits;
    } catch (error) {
      // One order that cannot be closed must not keep the rest holding stock.
      log.error("bank transfer expiry failed for an order", error, { scope: "admin-operations", orderId: candidate.id });
      failed.push(candidate.orderNumber);
    }
  }
  return { expired, failed, releasedUnits };
}

/**
 * Staff-only annotation. Order.notes is the buyer's own checkout note and
 * OrderStatusHistory is rendered to the buyer, so neither can hold an
 * internal remark. The audit log is admin-only, append-only and actor-stamped,
 * which is exactly what an internal note needs; it is filed under its own
 * entity type so the trail and the order page can list notes without
 * scanning status changes.
 */
export const ORDER_INTERNAL_NOTE_ENTITY = "OrderInternalNote";

export async function addOrderInternalNote(input: { orderId: string; actorId: string; note: string }) {
  const note = input.note.trim();
  if (!note) throw new AdminOperationError("A note is required", "note");
  return db.$transaction(async (tx) => {
    await requireCurrentAdminActor(tx, input.actorId);
    const order = await tx.order.findUnique({ where: { id: input.orderId }, select: { id: true, status: true } });
    if (!order) throw new AdminOperationError("Order not found");
    return tx.auditLog.create({
      data: {
        actorId: input.actorId,
        entityType: ORDER_INTERNAL_NOTE_ENTITY,
        entityId: order.id,
        action: AuditAction.CREATE,
        after: { note, orderStatus: order.status },
      },
    });
  });
}

// ─── WAREHOUSE STOCK ──────────────────────────────────────────────────────────

/**
 * Platform-side on-hand correction. Mirrors adjustInventory (which requires a
 * seller actor) with admin authority: the same stock fence, the same refusal
 * to go below the reserved quantity, the same compare-and-set and the same
 * ADJUSTMENT movement row, so the movement ledger reads identically whoever
 * made the correction.
 */
export async function adminAdjustStock(input: {
  stockId: string;
  newQty: number;
  reason: string;
  actorId: string;
  reference?: string;
  /** Deterministic seam after the stock fence is held. */
  afterStockLock?: () => Promise<void>;
}) {
  if (!Number.isInteger(input.newQty) || input.newQty < 0) {
    throw new AdminOperationError("On-hand quantity must be a whole number of zero or more", "newQty");
  }
  const reason = input.reason.trim();
  if (!reason) throw new AdminOperationError("An adjustment reason is required", "reason");

  const { productId, ...adjusted } = await db.$transaction(async (tx) => {
    await requireCurrentAdminActor(tx, input.actorId);
    await lockInventoryStockRows(tx, [input.stockId]);
    await input.afterStockLock?.();

    // Read only after the fence is held: the values compared below are the
    // values every other stock writer serialised on.
    const stock = await tx.inventoryStock.findUnique({
      where: { id: input.stockId },
      include: {
        product: { select: { id: true, sellerId: true } },
        variant: { select: { product: { select: { id: true, sellerId: true } } } },
      },
    });
    if (!stock) throw new AdminOperationError("Stock record not found");
    const sellerId = stock.product?.sellerId ?? stock.variant?.product.sellerId ?? null;
    if (input.newQty < stock.reservedQty) {
      throw new AdminOperationError(`On-hand cannot go below the ${stock.reservedQty} reserved for open orders`, "newQty");
    }
    if (input.newQty === stock.qty) {
      throw new AdminOperationError(`On-hand is already ${stock.qty}; nothing to adjust`, "newQty");
    }

    const { count } = await tx.inventoryStock.updateMany({
      where: { id: stock.id, qty: stock.qty, reservedQty: stock.reservedQty },
      data: { qty: input.newQty },
    });
    if (count !== 1) throw new AdminOperationError("Stock changed, reload");

    await tx.inventoryMovement.create({
      data: {
        stockId: stock.id,
        type: "ADJUSTMENT",
        qty: input.newQty,
        reference: input.reference?.trim() || undefined,
        notes: reason,
        createdBy: input.actorId,
      },
    });
    await tx.auditLog.create({
      data: {
        actorId: input.actorId,
        sellerId,
        entityType: "InventoryStock",
        entityId: stock.id,
        action: AuditAction.UPDATE,
        before: { qty: stock.qty, reservedQty: stock.reservedQty },
        after: {
          qty: input.newQty,
          movementType: "ADJUSTMENT",
          quantity: input.newQty,
          reference: input.reference?.trim() || null,
          reason,
          source: "ADMIN_ADJUST",
        },
      },
    });
    return {
      previousQty: stock.qty,
      qty: input.newQty,
      productId: stock.product?.id ?? stock.variant?.product.id ?? null,
    };
  });

  // Same follow-up as adjustInventory: these helpers open their own
  // transactions, so they run once the stock fence is released, and a failure
  // here must not report a committed correction as failed.
  if (productId) {
    try {
      await refreshProductHealth(productId);
      await generateProductIssues(productId);
    } catch (error) {
      log.error("admin stock listing health refresh failed", error, { scope: "admin-operations", productId });
    }
  }
  return adjusted;
}
