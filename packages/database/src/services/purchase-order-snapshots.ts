import type { Currency, Prisma } from "@prisma/client";
import { buildApprovalDecisionSnapshot } from "./commerce-governance";

export type DeliverySiteSnapshot = {
  label: string;
  line1: string;
  line2?: string;
  city: string;
  country: string;
  postalCode?: string;
  notes?: string;
};

export async function resolveDeliverySite(
  tx: Prisma.TransactionClient,
  companyId: string,
  deliverySiteId?: string,
): Promise<DeliverySiteSnapshot | undefined> {
  if (deliverySiteId === undefined) return undefined;
  const site = await tx.address.findFirst({ where: { id: deliverySiteId, companyId } });
  if (!site) throw new Error("Delivery site not found for this company");
  return {
    label: site.label,
    line1: site.line1,
    city: site.city,
    country: site.country,
    ...(site.line2 == null ? {} : { line2: site.line2 }),
    ...(site.postalCode == null ? {} : { postalCode: site.postalCode }),
  };
}

export function deliverySiteShippingAddress(value: Prisma.JsonValue): Record<string, string> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    ["label", "line1", "city", "country"].some((key) => typeof value[key] !== "string")
  ) {
    throw new Error("Invalid purchase order delivery site snapshot");
  }
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

export async function governingPolicy(
  client: Pick<Prisma.TransactionClient, "approvalPolicy">,
  companyId: string,
  currency: Currency,
  total: number,
) {
  return client.approvalPolicy.findFirst({
    where: { companyId, isActive: true, currency, thresholdAmount: { lte: total } },
    orderBy: { thresholdAmount: "desc" },
  });
}

/** Called only inside the company-governance transaction, including at award. */
export async function quoteApprovalEvidence(
  tx: Prisma.TransactionClient,
  quoteId: string,
  requesterSpendLimit: number | null,
  requiredDate: Date | null,
) {
  const quote = await tx.rFQQuote.findUniqueOrThrow({
    where: { id: quoteId },
    include: { items: { orderBy: { id: "asc" } }, rfq: { select: { companyId: true } } },
  });
  if (!quote.rfq.companyId) throw new Error("Company RFQ required for purchase order approval");
  const policy = await governingPolicy(
    tx,
    quote.rfq.companyId,
    quote.currency,
    Number(quote.total),
  );
  return {
    policy,
    commercialFingerprint: quote.commercialFingerprint,
    snapshot: {
      ...buildApprovalDecisionSnapshot({
        commercialFingerprint: quote.commercialFingerprint,
        requesterSpendLimit,
        policy: policy ? { ...policy, thresholdAmount: Number(policy.thresholdAmount) } : null,
      }),
      commercial: {
        quoteId: quote.id,
        rfqId: quote.rfqId,
        sellerId: quote.sellerId,
        revision: quote.revision,
        currency: quote.currency,
        validUntil: quote.validUntil.toISOString(),
        subtotal: quote.subtotal.toString(),
        vatAmount: quote.vatAmount.toString(),
        freightAmount: quote.freightAmount.toString(),
        freightVatRate: quote.freightVatRate.toString(),
        freightVatAmount: quote.freightVatAmount.toString(),
        total: quote.total.toString(),
        requiredDate: requiredDate?.toISOString() ?? null,
        notes: quote.notes,
        leadTimeDays: quote.leadTimeDays,
        paymentTermsDays: quote.paymentTermsDays,
        items: quote.items.map((line) => ({
          id: line.id,
          productId: line.productId,
          variantId: line.variantId,
          sku: line.sku,
          nameEn: line.nameEn,
          quantity: line.quantity,
          unitPrice: line.unitPrice.toString(),
          vatRate: line.vatRate.toString(),
          lineSubtotal: line.lineSubtotal.toString(),
          lineVatAmount: line.lineVatAmount.toString(),
          lineTotal: line.lineTotal.toString(),
        })),
      },
    },
  };
}
