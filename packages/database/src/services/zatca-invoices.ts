import { Prisma, type TaxInvoice, type ZatcaSubmissionStatus, type ZatcaTaxProfile } from "@prisma/client";
import { formatAmount, percentOf, toHalalas, type Halalas } from "../zatca/money";
import { PLATFORM_SUPPLIER_KEY, hasArabic, profileIssues, resolveSupplier } from "./zatca-profile";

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
  items: { nameAr: string; vatRate: Prisma.Decimal; total: Prisma.Decimal }[];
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
  if (order.items.some((item) => Number(item.vatRate) !== 15)) reasons.push("Only the standard 15% VAT rate is supported");
  if (order.items.some((item) => !hasArabic(item.nameAr))) reasons.push("A product has no Arabic name");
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

/** Why this supplier cannot be named on a document now. Null means it can. */
export function supplierHoldReason(supplierKey: string, profile: ZatcaTaxProfile | null): string | null {
  if (supplierKey === PLATFORM_SUPPLIER_KEY) {
    const ready = profile && !profileIssues(profile).length && profile.vatStatus === "REGISTERED" && profile.residency === "KSA";
    return ready ? null : "The platform tax profile is incomplete";
  }
  const route = resolveSupplier(supplierKey, profile);
  if (route.holdReason) return route.holdReason;
  if (route.supplierKey !== supplierKey) return "The seller is now supplied by the platform, not under its own name";
  return profileIssues(profile).length ? "The seller's tax profile is incomplete" : null;
}

/**
 * One invoice draft per supplier of a paid order, inside the payment
 * transaction. Nothing here may undo the payment: a failure rolls back to a
 * savepoint, leaves no drafts and is logged.
 */
export async function ensureSellerInvoiceDrafts(tx: InvoiceTx, orderId: string): Promise<TaxInvoice[]> {
  await tx.$executeRaw(Prisma.sql`SAVEPOINT zatca_drafts`);
  try {
    const drafts = await createDrafts(tx, orderId);
    await tx.$executeRaw(Prisma.sql`RELEASE SAVEPOINT zatca_drafts`);
    return drafts;
  } catch (error) {
    await tx.$executeRaw(Prisma.sql`ROLLBACK TO SAVEPOINT zatca_drafts`);
    console.error(`[zatca] invoice drafts were not created for order ${orderId}:`, error);
    return [];
  }
}

async function createDrafts(tx: InvoiceTx, orderId: string): Promise<TaxInvoice[]> {
  // A replay, or rows written before supplier keys existed: leave them as they are.
  const existing = await tx.taxInvoice.findMany({ where: { orderId }, orderBy: { createdAt: "asc" } });
  if (existing.length) return existing;

  const order = await tx.order.findUnique({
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
  if (!order) throw new Error("Order not found while preparing invoice drafts");
  if (order.paymentStatus !== "PAID") throw new Error("Invoice drafts require a paid order");
  if (!order.items.length) throw new Error("A paid order without seller lines cannot be invoiced");

  const sellerIds = [...new Set(order.items.map((item) => item.sellerId))].filter((id) => id !== PLATFORM_SUPPLIER_KEY);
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

  for (const item of order.items) {
    const route = resolveSupplier(item.sellerId, profiles.get(item.sellerId) ?? null);
    const target = group(route.supplierKey);
    if (route.holdReason) target.holds.add(route.holdReason);
    target.lines.push({
      orderItemId: item.id,
      sku: item.sku,
      nameEn: item.nameEn,
      nameAr: item.nameAr,
      quantity: item.quantity,
      unitPrice: item.unitPrice.toFixed(2),
      vatRate: item.vatRate.toFixed(2),
      vatAmount: item.vatAmount.toFixed(2),
      total: item.total.toFixed(2),
    });
  }
  const delivery = deliveryCharge(order);
  if (delivery.net > 0) {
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

  const orderHolds = orderHoldReasons(order);
  const created: TaxInvoice[] = [];
  for (const [supplierKey, { lines, holds, delivery: fee }] of groups) {
    const platform = supplierKey === PLATFORM_SUPPLIER_KEY;
    const profile = profiles.get(supplierKey) ?? null;
    if (!holds.size) {
      const reason = supplierHoldReason(supplierKey, profile);
      if (reason) holds.add(reason);
    }
    const seller = sellers.find((row) => row.id === supplierKey);
    const rows = [...lines, ...(fee ? [fee] : [])];
    const total = rows.reduce((sum, row) => sum + toHalalas(row.total), 0);
    const vat = rows.reduce((sum, row) => sum + toHalalas(row.vatAmount), 0);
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
    const invoice = await tx.taxInvoice.upsert({
      // (orderId, sellerId) cannot make the platform's row, with no seller, idempotent.
      where: { orderId_supplierKey: { orderId: order.id, supplierKey } },
      update: {},
      create: {
        orderId: order.id,
        sellerId: platform ? null : supplierKey,
        supplierKey,
        totalAmount: new Prisma.Decimal(formatAmount(total)),
        vatAmount: new Prisma.Decimal(formatAmount(vat)),
        netAmount: new Prisma.Decimal(formatAmount(total - vat)),
        currency: order.currency,
        invoiceType: order.companyId ? "STANDARD" : "SIMPLIFIED",
        holdReason: [...orderHolds, ...holds].join("; ") || null,
        buyerSnapshot: buyerSnapshot as Prisma.InputJsonValue,
        sellerSnapshot: sellerSnapshot as Prisma.InputJsonValue,
      },
    });
    created.push(invoice);
  }
  return created;
}
