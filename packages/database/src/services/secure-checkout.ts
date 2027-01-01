import { TRADING_SELLER_SELECT, isSellerTrading } from "./seller-visibility";
import type { Currency, PaymentMethod, UserRole } from "@prisma/client";
import { db } from "../index";
import { createOrder } from "./orders";
import { assertGovernedB2BCheckout, assertMinimumOrderQuantity, assertRequiredVariantSelection } from "./checkout-invariants";

const CUSTOMER_ROLES = new Set<UserRole>([
  "CONSUMER",
  "COMPANY_ADMIN",
  "COMPANY_BUYER",
  "COMPANY_APPROVER",
]);

export interface SecureCheckoutItemInput {
  /** Internal governed PO line identity; keeps repeated SKUs at their negotiated prices. */
  purchaseOrderItemId?: string;
  productId: string;
  variantId?: string;
  quantity: number;
}

export interface SecureCheckoutInput {
  userId: string;
  type: "B2C" | "B2B";
  currency: Currency;
  items: SecureCheckoutItemInput[];
  shippingAddress: Record<string, string>;
  paymentMethod?: PaymentMethod;
  notes?: string;
  purchaseOrderId?: string;
  couponCode?: string;
  idempotencyKey?: string;
  requestFingerprint?: string;
  /** Internal tenant boundary; HTTP checkout remains on the default tenant. */
  tenantKey?: string;
  /** Internal-only immutable terms carried from the locked governed PO claim. */
  governedCommercial?: {
    total: number;
    freightAmount?: number;
    freightVatRate?: number;
    freightVatAmount?: number;
    lines: Array<{
      purchaseOrderItemId?: string;
      lineSubtotal?: number;
      vatAmount?: number;
      productId: string;
      variantId?: string | null;
      sellerId: string;
      quantity: number;
      unitPrice: number;
      vatRate: number;
      sourcePriceId?: string | null;
      sku: string;
      nameEn: string;
    }>;
  };
  /** PostgreSQL concurrency-test seam; never supplied by an HTTP caller. */
  afterIntegrationRoutingLocks?: () => Promise<void>;
}

/**
 * Security boundary for customer checkout.
 *
 * Browser/cart state is intentionally treated as untrusted. In particular:
 *  - sellerId is derived from Product.sellerId, never accepted from the caller;
 *  - product publication/channel eligibility is re-checked at checkout;
 *  - products with active variants require an explicit active selection;
 *  - sellers must still be active;
 *  - B2B company identity is derived from the authenticated user's membership;
 *  - a B2B PO, when supplied, must belong to that same company and be approved;
 *  - duplicate cart lines are normalized before stock/pricing evaluation;
 *  - coupon text may be supplied, but every discount amount is server-derived.
 */
export async function secureCreateOrder(input: SecureCheckoutInput) {
  if (input.items.length === 0) throw new Error("Order must contain at least one item");
  assertGovernedB2BCheckout(input.type, input.purchaseOrderId, Boolean(input.governedCommercial));
  if (input.governedCommercial && (input.type !== "B2B" || !input.purchaseOrderId || input.couponCode)) {
    throw new Error("Governed commercial terms require a B2B purchase-order placement without promotions");
  }

  const user = await db.user.findUnique({
    where: { id: input.userId },
    include: {
      companyMember: {
        include: { company: true },
      },
    },
  });

  if (!user || user.deletedAt || user.status !== "ACTIVE") {
    throw new Error("Customer account is not active");
  }
  if (!CUSTOMER_ROLES.has(user.role)) {
    throw new Error("This account is not permitted to place customer orders");
  }

  let companyId: string | undefined;
  if (input.type === "B2B") {
    const member = user.companyMember;
    if (!member || !member.isActive || member.company.status !== "ACTIVE" || member.company.deletedAt) {
      throw new Error("An active verified company membership is required for B2B checkout");
    }
    companyId = member.companyId;

    if (input.purchaseOrderId) {
      const po = await db.purchaseOrder.findFirst({
        where: {
          id: input.purchaseOrderId,
          companyId,
          status: { in: ["APPROVED", "PLACING", "ORDERED"] },
        },
        select: { id: true },
      });
      if (!po) throw new Error("Purchase order is not approved for this company");
    }
  } else if (input.purchaseOrderId) {
    throw new Error("Purchase orders can only be used for B2B checkout");
  }

  const productIds = [...new Set(input.items.map((item) => item.productId))];
  const products = await db.product.findMany({
    where: { id: { in: productIds }, deletedAt: null },
    select: {
      id: true,
      nameEn: true,
      sellerId: true,
      status: true,
      isB2CEnabled: true,
      isB2BEnabled: true,
      moq: true,
      seller: { select: TRADING_SELLER_SELECT },
      variants: { select: { id: true, isActive: true } },
    },
  });
  const productMap = new Map(products.map((p) => [p.id, p]));
  const trustedByLine = new Map<string, { purchaseOrderItemId?: string; productId: string; variantId?: string; quantity: number; sellerId: string }>();

  for (const item of input.items) {
    const product = productMap.get(item.productId);
    if (!product || product.status !== "ACTIVE") {
      throw new Error(`Product ${item.productId} is unavailable`);
    }
    if (!isSellerTrading(product.seller)) {
      throw new Error(`Seller for "${product.nameEn}" is unavailable`);
    }
    if (input.type === "B2B" && !product.isB2BEnabled) {
      throw new Error(`"${product.nameEn}" is not available for B2B ordering`);
    }
    if (input.type === "B2C" && !product.isB2CEnabled) {
      throw new Error(`"${product.nameEn}" is not available for B2C ordering`);
    }

    assertRequiredVariantSelection(product.nameEn, product.variants, item.variantId);
    if (item.variantId) {
      const variant = product.variants.find((v) => v.id === item.variantId);
      if (!variant || !variant.isActive) {
        throw new Error(`Selected variant is unavailable for "${product.nameEn}"`);
      }
    }

    const key = `${item.productId}::${item.variantId ?? ""}::${input.governedCommercial ? item.purchaseOrderItemId ?? "" : ""}`;
    const existing = trustedByLine.get(key);
    const quantity = (existing?.quantity ?? 0) + item.quantity;
    if (quantity > 100000) throw new Error(`Requested quantity for "${product.nameEn}" exceeds checkout limit`);
    trustedByLine.set(key, {
      purchaseOrderItemId: input.governedCommercial ? item.purchaseOrderItemId : undefined,
      productId: item.productId,
      variantId: item.variantId,
      quantity,
      sellerId: product.sellerId,
    });
  }
  for (const line of trustedByLine.values()) {
    const product = productMap.get(line.productId)!;
    assertMinimumOrderQuantity(product.nameEn, line.quantity, product.moq);
  }

  return createOrder({
    userId: input.userId,
    companyId,
    type: input.type,
    currency: input.currency,
    items: [...trustedByLine.values()],
    shippingAddress: input.shippingAddress,
    paymentMethod: input.paymentMethod,
    notes: input.notes,
    purchaseOrderId: input.purchaseOrderId,
    couponCode: input.couponCode?.trim() || undefined,
    idempotencyKey: input.idempotencyKey,
    requestFingerprint: input.requestFingerprint,
    tenantKey: input.tenantKey,
    governedCommercial: input.governedCommercial,
    afterIntegrationRoutingLocks: input.afterIntegrationRoutingLocks,
  });
}
