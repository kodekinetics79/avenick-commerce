import { Prisma, type TaxInvoice, type ZatcaSubmissionStatus, type ZatcaTaxProfile } from "@prisma/client";
import { db } from "../client";
import { formatAmount, percentOf, toHalalas, type Halalas } from "../zatca/money";
import {
  PLATFORM_SUPPLIER_KEY,
  errorTag,
  hasArabic,
  issuerKey,
  lateSupplyKey,
  profileIssues,
  resolveSupplier,
} from "./zatca-profile";

type InvoiceTx = Pick<
  Prisma.TransactionClient,
  "order" | "sellerProfile" | "taxInvoice" | "zatcaTaxProfile" | "$executeRaw"
>;

export const ZATCA_ACCEPTED_STATUSES = [
  "REPORTED",
  "CLEARED",
] as const satisfies readonly ZatcaSubmissionStatus[];

/** One order line as saved on its draft. Money is a two-decimal string. */
export type InvoiceSnapshotLine = {
  orderItemId: string;
  sku: string;
  nameEn: string;
  nameAr: string;
  quantity: number;
  unitPrice: string;
  vatRate: string;
  vatAmount: string;
  total: string;
};
export type InvoiceSnapshotDelivery = { amount: string; vatAmount: string; total: string };

type HoldOrder = {
  currency: string;
  shippingAddress: unknown;
  shippingAmount: Prisma.Decimal;
  shippingVatAmount: Prisma.Decimal | null;
  total: Prisma.Decimal;
  items: { total: Prisma.Decimal }[];
};

const itemsTotal = (order: HoldOrder): Halalas => order.items.reduce((sum, item) => sum + toHalalas(item.total), 0);

/** The delivery fee as checkout saved it; an older order's VAT is what the total leaves over. */
export function deliveryCharge(order: HoldOrder): { net: Halalas; vat: Halalas } {
  const net = toHalalas(order.shippingAmount);
  const vat =
    order.shippingVatAmount != null
      ? toHalalas(order.shippingVatAmount)
      : Math.max(0, toHalalas(order.total) - itemsTotal(order) - net);
  return { net, vat };
}

/** Why nothing on this order can be issued, whoever supplies it. */
export function orderHoldReasons(order: HoldOrder): string[] {
  const reasons: string[] = [];
  const country = (order.shippingAddress as { country?: unknown } | null)?.country;
  if (order.currency !== "SAR") reasons.push("Only SAR orders can be invoiced");
  if (typeof country !== "string" || country.trim().toUpperCase() !== "SA") {
    reasons.push("The delivery address is not in Saudi Arabia");
  }
  if (order.shippingVatAmount == null) {
    reasons.push("The order predates the saved VAT split, so its delivery VAT is unknown");
    return reasons;
  }
  const delivery = deliveryCharge(order);
  if (Math.abs(delivery.vat - percentOf(delivery.net, 15)) > 1) reasons.push("The delivery VAT is not 15% of the delivery fee");
  // The invoices of an order must add up to what was charged, give or take rounding.
  if (Math.abs(toHalalas(order.total) - itemsTotal(order) - delivery.net - delivery.vat) > order.items.length + 1) {
    reasons.push("The order total does not match its lines and delivery");
  }
  return reasons;
}

/** Why these lines cannot be named on a document. They hold only their own supplier's draft. */
export function itemHoldReasons(items: { nameAr: string; vatRate: Prisma.Decimal | string }[]): string[] {
  const reasons = new Set<string>();
  for (const { nameAr, vatRate } of items) {
    if (Number(vatRate) !== 15) reasons.add("Only the standard 15% VAT rate is supported");
    if (!hasArabic(nameAr)) reasons.add("A product has no Arabic name");
    // The document model's limits on a line name.
    else if (nameAr.trim().length < 3 || nameAr.length > 1000) {
      reasons.add("A product's Arabic name must be 3 to 1000 characters");
    }
  }
  return [...reasons];
}

export const SUPPLIED_BY_PLATFORM = "The seller is now supplied by the platform, not under its own name";

/** Why this supplier cannot be named on a document now. Null means it can. */
export function supplierHoldReason(supplierKey: string, profile: ZatcaTaxProfile | null): string | null {
  if (supplierKey === PLATFORM_SUPPLIER_KEY) {
    const ready = profile && !profileIssues(profile).length && profile.vatStatus === "REGISTERED" && profile.residency === "KSA";
    return ready ? null : "The platform tax profile is incomplete";
  }
  const route = resolveSupplier(supplierKey, profile);
  if (route.holdReason) return route.holdReason;
  if (route.supplierKey !== supplierKey) return SUPPLIED_BY_PLATFORM;
  return profileIssues(profile).length ? "The seller's tax profile is incomplete" : null;
}

/**
 * One invoice draft per supplier of a paid order, inside the payment
 * transaction. A drafting failure may not undo the payment: it rolls back to a
 * savepoint and is logged, and the order is marked for the scheduled run to draft.
 */
export async function ensureSellerInvoiceDrafts(tx: InvoiceTx, orderId: string): Promise<TaxInvoice[]> {
  await tx.$executeRaw(Prisma.sql`SAVEPOINT zatca_drafts`);
  try {
    const drafts = await createDrafts(tx, orderId);
    await tx.$executeRaw(Prisma.sql`RELEASE SAVEPOINT zatca_drafts`);
    return drafts;
  } catch (error) {
    await tx.$executeRaw(Prisma.sql`ROLLBACK TO SAVEPOINT zatca_drafts`);
    console.error(`[zatca] invoice drafts were not created for order ${orderId}: ${errorTag(error)}`);
    // Outside any catch: a paid order with neither drafts nor this mark would be lost for good.
    await tx.$executeRaw(Prisma.sql`INSERT INTO "ZatcaOwedDraft" ("orderId") VALUES (${orderId}) ON CONFLICT DO NOTHING`);
    return [];
  }
}

async function createDrafts(tx: InvoiceTx, orderId: string): Promise<TaxInvoice[]> {
  // A replay: leave the rows as they are. redraftOrder is what changes them.
  const existing = await tx.taxInvoice.findMany({ where: { orderId }, orderBy: { createdAt: "asc" } });
  if (existing.length) return existing;

  const order = await loadOrder(tx, orderId);
  if (!order) throw new Error("Order not found while preparing invoice drafts");
  if (order.paymentStatus !== "PAID") throw new Error("Invoice drafts require a paid order");
  if (!order.items.length) throw new Error("A paid order without seller lines cannot be invoiced");
  return regroup(tx, order, []);
}

/** Marked orders that still have no draft. `scope` narrows them to these suppliers' sales. */
export const awaitingDrafts = (scope?: string[]): Prisma.OrderWhereInput => ({
  paymentStatus: { in: ["PAID", "REFUNDED"] },
  status: { not: "CANCELLED" },
  items: { some: scope && !scope.includes(PLATFORM_SUPPLIER_KEY) ? { sellerId: { in: scope } } : {} },
  taxInvoices: { none: {} },
});

const REDRAFT_OPTIONS = { timeout: 20_000, maxWait: 20_000 } as const;

/**
 * Groups a paid order by supplier again, for the rows that have no document:
 * after a seller's VAT answer is saved or verified, or for a draft written
 * before supplier keys existed. A row with a document is never touched.
 */
export async function redraftOrder(orderId: string): Promise<TaxInvoice[]> {
  return db.$transaction(async (tx) => {
    // The lock payments take, so this never runs beside a payment of the order.
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`order-payment:${orderId}`}))`);
    // And the rows, so that none is issued while it is being regrouped.
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "TaxInvoice" WHERE "orderId" = ${orderId} ORDER BY id FOR UPDATE`);
    const rows = await tx.taxInvoice.findMany({
      where: { orderId },
      orderBy: { createdAt: "asc" },
      include: { zatcaDocuments: { select: { id: true } } },
    });
    const order = await loadOrder(tx, orderId);
    const paid = order?.paymentStatus === "PAID" || order?.paymentStatus === "REFUNDED";
    if (!order || !paid || order.status === "CANCELLED" || !order.items.length) return rows;
    return regroup(tx, order, rows);
  }, REDRAFT_OPTIONS);
}

/** Redrafts the orders where this seller still has a draft of its own. Never throws. */
export async function redraftSellerOrders(sellerId: string): Promise<void> {
  try {
    const rows = await db.taxInvoice.findMany({
      where: { sellerId, issuedAt: null, zatcaDocuments: { none: {} } },
      distinct: ["orderId"],
      select: { orderId: true },
    });
    for (const { orderId } of rows) {
      await redraftOrder(orderId).catch((error) => console.error(`[zatca] order ${orderId} was not redrafted: ${errorTag(error)}`));
    }
  } catch (error) {
    console.error(`[zatca] orders of seller ${sellerId} were not redrafted: ${errorTag(error)}`);
  }
}

function loadOrder(tx: InvoiceTx, orderId: string) {
  return tx.order.findUnique({
    where: { id: orderId },
    include: {
      items: {
        orderBy: { id: "asc" },
        select: {
          id: true,
          sellerId: true,
          sku: true,
          nameEn: true,
          nameAr: true,
          product: { select: { nameAr: true } },
          quantity: true,
          unitPrice: true,
          vatRate: true,
          vatAmount: true,
          total: true,
        },
      },
      user: { select: { firstName: true, lastName: true } },
      company: {
        select: { nameEn: true, nameAr: true, vatNumber: true, crNumber: true, country: true, city: true },
      },
    },
  });
}

type DraftOrder = NonNullable<Awaited<ReturnType<typeof loadOrder>>>;
type DraftRow = TaxInvoice & { zatcaDocuments?: { id: string }[] };
type Snapshot = { lines?: Partial<InvoiceSnapshotLine>[]; delivery?: InvoiceSnapshotDelivery };

const snapshotOf = (row: TaxInvoice) => (row.sellerSnapshot ?? {}) as Snapshot;
const rowKey = (row: TaxInvoice) => row.supplierKey ?? row.sellerId ?? PLATFORM_SUPPLIER_KEY;

/** Writes one draft per supplier for everything no issued row already covers. */
async function regroup(tx: InvoiceTx, order: DraftOrder, rows: DraftRow[]): Promise<TaxInvoice[]> {
  const frozen = rows.filter((row) => row.issuedAt || row.zatcaDocuments?.length);
  const open = rows.filter((row) => !frozen.includes(row));

  const covered = new Set<string>();
  for (const row of frozen) {
    const lines = snapshotOf(row).lines ?? [];
    const ids = lines.flatMap((line) => line.orderItemId ?? []);
    // A row from before line ids were saved covers all of its seller's lines.
    const items = ids.length && ids.length === lines.length ? ids : order.items.filter((item) => item.sellerId === row.sellerId).map((item) => item.id);
    for (const id of items) covered.add(id);
  }
  const platformClosed = frozen.some((row) => rowKey(row) === PLATFORM_SUPPLIER_KEY);
  // Who supplies a sale is settled when it is made: lines the platform drafted stay with it.
  const platformLines = new Set(
    open
      .filter((row) => issuerKey(rowKey(row)) === PLATFORM_SUPPLIER_KEY)
      .flatMap((row) => snapshotOf(row).lines?.map((line) => line.orderItemId) ?? []),
  );
  const items = order.items.filter((item) => !covered.has(item.id));

  const sellerIds = [...new Set(items.map((item) => item.sellerId))].filter((id) => id !== PLATFORM_SUPPLIER_KEY);
  const sellers = await tx.sellerProfile.findMany({
    where: { id: { in: sellerIds } },
    select: {
      id: true,
      businessNameEn: true,
      businessNameAr: true,
      crNumber: true,
      vatNumber: true,
      country: true,
      city: true,
    },
  });
  if (sellers.length !== sellerIds.length) throw new Error("An order line references a missing seller");
  const profiles = new Map(
    (await tx.zatcaTaxProfile.findMany({ where: { supplierKey: { in: [...sellerIds, PLATFORM_SUPPLIER_KEY] } } })).map(
      (profile) => [profile.supplierKey, profile],
    ),
  );

  type Group = { lines: InvoiceSnapshotLine[]; holds: Set<string>; delivery?: InvoiceSnapshotDelivery };
  const groups = new Map<string, Group>();
  const group = (supplierKey: string) => {
    const found = groups.get(supplierKey) ?? { lines: [], holds: new Set<string>() };
    groups.set(supplierKey, found);
    return found;
  };

  for (const item of items) {
    const route = platformLines.has(item.id)
      ? resolveSupplier(PLATFORM_SUPPLIER_KEY, null)
      : resolveSupplier(item.sellerId, profiles.get(item.sellerId) ?? null);
    // A signed platform invoice takes no more goods, so each later seller's go on a row of their own.
    const late = platformClosed && route.supplierKey === PLATFORM_SUPPLIER_KEY && item.sellerId !== PLATFORM_SUPPLIER_KEY;
    const target = group(late ? lateSupplyKey(item.sellerId) : route.supplierKey);
    if (route.holdReason) target.holds.add(route.holdReason);
    target.lines.push({
      orderItemId: item.id,
      sku: item.sku,
      nameEn: item.nameEn,
      // The checkout copy, unless it is not Arabic and the product's name now is.
      nameAr: !hasArabic(item.nameAr) && hasArabic(item.product.nameAr) ? item.product.nameAr : item.nameAr,
      quantity: item.quantity,
      unitPrice: item.unitPrice.toFixed(2),
      vatRate: item.vatRate.toFixed(2),
      vatAmount: item.vatAmount.toFixed(2),
      total: item.total.toFixed(2),
    });
  }
  const delivery = deliveryCharge(order);
  if (delivery.net > 0 && !platformClosed && !frozen.some((row) => snapshotOf(row).delivery)) {
    group(PLATFORM_SUPPLIER_KEY).delivery = {
      amount: formatAmount(delivery.net),
      vatAmount: formatAmount(delivery.vat),
      total: formatAmount(delivery.net + delivery.vat),
    };
  }

  const buyerSnapshot = order.company
    ? {
        kind: "COMPANY",
        nameEn: order.company.nameEn,
        nameAr: order.company.nameAr,
        vatNumber: order.company.vatNumber,
        crNumber: order.company.crNumber,
        country: order.company.country,
        city: order.company.city,
        shippingAddress: order.shippingAddress,
      }
    : {
        kind: "INDIVIDUAL",
        nameEn: `${order.user.firstName} ${order.user.lastName}`.trim(),
        shippingAddress: order.shippingAddress,
      };

  // Rows no longer needed go first, so their seller's place is free. What a
  // person entered on them moves with the lines.
  const stale = open.filter((row) => !groups.has(rowKey(row)));
  if (stale.length) await tx.taxInvoice.deleteMany({ where: { id: { in: stale.map((row) => row.id) } } });

  const orderHolds = orderHoldReasons(order);
  const drafts: TaxInvoice[] = [];
  for (const [supplierKey, { lines, holds, delivery: fee }] of groups) {
    if (frozen.some((row) => rowKey(row) === supplierKey)) continue;
    const issuer = issuerKey(supplierKey);
    const platform = issuer === PLATFORM_SUPPLIER_KEY;
    const profile = profiles.get(issuer) ?? null;
    const reason = supplierHoldReason(issuer, profile);
    if (reason) holds.add(reason);
    for (const reason of itemHoldReasons(lines)) holds.add(reason);
    const seller = sellers.find((row) => row.id === supplierKey);
    const amounts = [...lines, ...(fee ? [fee] : [])];
    const total = amounts.reduce((sum, row) => sum + toHalalas(row.total), 0);
    const vat = amounts.reduce((sum, row) => sum + toHalalas(row.vatAmount), 0);
    const sellerSnapshot = {
      ...(platform
        ? {
            businessNameEn: profile?.legalNameEn ?? null,
            businessNameAr: profile?.legalNameAr ?? null,
            crNumber: profile?.idScheme === "CRN" ? profile.idNumber : null,
            vatNumber: profile?.vatNumber ?? null,
            country: profile?.countryCode ?? null,
            city: profile?.cityEn ?? null,
          }
        : {
            businessNameEn: seller!.businessNameEn,
            businessNameAr: seller!.businessNameAr,
            crNumber: seller!.crNumber,
            vatNumber: seller!.vatNumber,
            country: seller!.country,
            city: seller!.city,
          }),
      lines,
      ...(fee ? { delivery: fee } : {}),
    };

    const row = open.find((candidate) => rowKey(candidate) === supplierKey);
    const itemIds = new Set(lines.map((line) => line.orderItemId));
    const sellersHere = new Set(items.filter((item) => itemIds.has(item.id)).map((item) => item.sellerId));
    // Only a seller's own draft moves; these are the ones whose goods are now here.
    const movedHere = stale.filter((old) => old.sellerId && sellersHere.has(old.sellerId));
    const carried = <K extends "buyerDetails" | "supplyDate" | "purchaseOrderRef">(field: K) =>
      row?.[field] ?? movedHere.find((old) => old[field] != null)?.[field] ?? undefined;
    // Free text from several drafts is all kept; a person can edit what is too long.
    const joined = (field: "notes" | "paymentTerms") =>
      [...new Set([row, ...movedHere].flatMap((old) => old?.[field] ?? []))].join("\n") || undefined;
    const buyerDetails = carried("buyerDetails") as { vatNumber?: string } | undefined;
    const data = {
      sellerId: platform ? null : supplierKey,
      supplierKey,
      totalAmount: new Prisma.Decimal(formatAmount(total)),
      vatAmount: new Prisma.Decimal(formatAmount(vat)),
      netAmount: new Prisma.Decimal(formatAmount(total - vat)),
      currency: order.currency,
      invoiceType: order.companyId || buyerDetails?.vatNumber ? ("STANDARD" as const) : ("SIMPLIFIED" as const),
      holdReason: [...orderHolds, ...holds].join("; ") || null,
      sellerSnapshot: sellerSnapshot as Prisma.InputJsonValue,
      buyerDetails: buyerDetails as Prisma.InputJsonValue | undefined,
      supplyDate: carried("supplyDate") as Date | undefined,
      purchaseOrderRef: carried("purchaseOrderRef") as string | undefined,
      notes: joined("notes"),
      paymentTerms: joined("paymentTerms"),
    };
    const create = { ...data, orderId: order.id, buyerSnapshot: buyerSnapshot as Prisma.InputJsonValue };
    drafts.push(
      row
        ? await tx.taxInvoice.update({ where: { id: row.id }, data })
        : // (orderId, sellerId) cannot make the platform's row, with no seller, idempotent.
          await tx.taxInvoice.upsert({
            where: { orderId_supplierKey: { orderId: order.id, supplierKey } },
            update: {},
            create,
          }),
    );
  }
  return [...frozen, ...drafts];
}
