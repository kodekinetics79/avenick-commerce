import { Prisma } from "@prisma/client";
import { log } from "@avenick/observability";
import { db } from "../client";
import { requireCurrentAdminActor } from "./checkout-invariants";
import {
  ensureSellerInvoiceDrafts,
  lockTaxDocuments,
  nextDocumentNumber,
  renderUblDocument,
} from "./zatca-invoices";

const zero = new Prisma.Decimal(0);

/**
 * Credit every issued tax invoice that a completed refund reverses, and remove
 * drafts that can no longer be issued. Runs inside the refund's transaction and
 * is safe to call twice for the same refund.
 *
 * A return refund credits that seller's invoice by the refunded net and VAT. A
 * refund with no return is a whole-order cancellation: everything still invoiced
 * is credited, delivery included. No invoice is credited beyond its own total.
 */
export async function issueCreditNotesForRefund(tx: Prisma.TransactionClient, refundId: string): Promise<void> {
  const ref = await tx.refund.findUnique({ where: { id: refundId }, select: { orderId: true } });
  if (!ref) throw new Error("Refund not found while issuing credit notes");
  await lockTaxDocuments(tx, ref.orderId);

  const refund = await tx.refund.findUniqueOrThrow({
    where: { id: refundId },
    include: { returnRequest: { select: { sellerId: true } } },
  });
  if (refund.status !== "COMPLETED") return;
  const cancellation = !refund.returnRequestId;

  const invoices = await tx.taxInvoice.findMany({
    where: {
      orderId: refund.orderId,
      ...(cancellation ? {} : { sellerId: refund.returnRequest!.sellerId }),
    },
    include: { creditNotes: true },
  });
  // Sellers in id order, the platform last: the same order invoices are numbered in.
  invoices.sort((a, b) =>
    a.sellerId === null ? 1 : b.sellerId === null ? -1 : a.sellerId.localeCompare(b.sellerId),
  );

  for (const invoice of invoices) {
    if (!invoice.invoiceNo || !invoice.issuedAt) {
      if (cancellation && invoice.submissionStatus === "DRAFT")
        await tx.taxInvoice.delete({ where: { id: invoice.id } });
      continue;
    }
    if (invoice.creditNotes.some((note) => note.refundId === refund.id)) continue;

    let net = invoice.netAmount;
    let vat = invoice.vatAmount;
    for (const note of invoice.creditNotes) {
      net = net.sub(note.netAmount);
      vat = vat.sub(note.vatAmount);
    }
    if (!cancellation) {
      let refundNet = refund.netAmount;
      let refundVat = refund.vatAmount;
      // Refunds recorded without a split are split in the invoice's proportion.
      if (refundNet.isZero() && refundVat.isZero() && !invoice.totalAmount.isZero()) {
        refundVat = refund.amount.mul(invoice.vatAmount).div(invoice.totalAmount).toDecimalPlaces(2);
        refundNet = refund.amount.sub(refundVat);
      }
      net = Prisma.Decimal.min(net, refundNet);
      vat = Prisma.Decimal.min(vat, refundVat);
    }
    net = Prisma.Decimal.max(net, zero);
    vat = Prisma.Decimal.max(vat, zero);
    if (net.add(vat).isZero()) continue;

    const creditNoteNo = invoice.sellerId
      ? await nextDocumentNumber(tx, `credit-note:seller:${invoice.sellerId}`, "CN")
      : await nextDocumentNumber(tx, "credit-note:platform", "PCN");
    await tx.creditNote.create({
      data: {
        taxInvoiceId: invoice.id,
        refundId: refund.id,
        sellerId: invoice.sellerId,
        creditNoteNo,
        netAmount: net,
        vatAmount: vat,
        totalAmount: net.add(vat),
        currency: invoice.currency,
        reason: refund.reason?.trim() || (cancellation ? "Order cancelled" : "Goods returned"),
      },
    });
  }
}

/** The unsigned XML of a credit note, rendered from the invoice it reverses. */
export function renderCreditNoteXml(
  note: Prisma.CreditNoteGetPayload<{ include: { taxInvoice: true } }>,
) {
  const invoice = note.taxInvoice;
  const rate = note.netAmount.isZero() ? zero : note.vatAmount.mul(100).div(note.netAmount).toDecimalPlaces(2);
  return renderUblDocument({
    typeCode: "381",
    number: note.creditNoteNo,
    uuid: note.uuid,
    issuedAt: note.issuedAt,
    invoiceType: invoice.invoiceType,
    currency: note.currency,
    sellerSnapshot: invoice.sellerSnapshot,
    buyerSnapshot: invoice.buyerSnapshot,
    originalNumber: invoice.invoiceNo,
    reason: note.reason,
    net: note.netAmount,
    vat: note.vatAmount,
    total: note.totalAmount,
    lines: [
      { name: note.reason, quantity: 1, unitPrice: note.netAmount, net: note.netAmount, vat: note.vatAmount, vatRate: rate },
    ],
  }).xml;
}

/**
 * Bring existing orders up to date: issue the invoices their drafts should have
 * become, add missing delivery invoices, and credit refunds that predate credit
 * notes. Each order is its own transaction, so one bad row does not stop the run.
 */
export async function backfillTaxDocuments(actorId: string, options: { orderIds?: string[] } = {}) {
  await db.$transaction((tx) => requireCurrentAdminActor(tx, actorId));

  const where: Prisma.OrderWhereInput = {
    ...(options.orderIds ? { id: { in: options.orderIds } } : {}),
    OR: [
      {
        paymentStatus: "PAID",
        status: { not: "CANCELLED" },
        OR: [
          { taxInvoices: { none: {} } },
          { taxInvoices: { some: { invoiceNo: null } } },
          { shippingAmount: { gt: 0 }, taxInvoices: { none: { sellerId: null } } },
        ],
      },
      { taxInvoices: { some: {} }, refunds: { some: { status: "COMPLETED", creditNotes: { none: {} } } } },
    ],
  };

  const result = { orders: 0, issued: 0, credited: 0, failed: 0 };
  let cursor: string | undefined;
  for (;;) {
    const batch = await db.order.findMany({
      where,
      select: { id: true },
      orderBy: { id: "asc" },
      take: 200,
      // Keyset paging: processed orders may drop out of the filter.
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (batch.length === 0) break;
    cursor = batch[batch.length - 1]!.id;
    for (const { id } of batch) {
      result.orders += 1;
      try {
        const counts = await db.$transaction(async (tx) => {
          await lockTaxDocuments(tx, id);
          const issuedBefore = await tx.taxInvoice.count({ where: { orderId: id, issuedAt: { not: null } } });
          const creditedBefore = await tx.creditNote.count({ where: { taxInvoice: { orderId: id } } });
          const order = await tx.order.findUniqueOrThrow({
            where: { id },
            select: {
              paymentStatus: true,
              status: true,
              refunds: { where: { status: "COMPLETED" }, select: { id: true }, orderBy: { createdAt: "asc" } },
            },
          });
          if (order.paymentStatus === "PAID" && order.status !== "CANCELLED")
            await ensureSellerInvoiceDrafts(tx, id);
          for (const refund of order.refunds) await issueCreditNotesForRefund(tx, refund.id);
          return {
            issued: (await tx.taxInvoice.count({ where: { orderId: id, issuedAt: { not: null } } })) - issuedBefore,
            credited: (await tx.creditNote.count({ where: { taxInvoice: { orderId: id } } })) - creditedBefore,
          };
        });
        result.issued += counts.issued;
        result.credited += counts.credited;
      } catch (error) {
        log.error("Tax document backfill failed for an order", error, { orderId: id });
        result.failed += 1;
      }
    }
  }

  await db.auditLog.create({
    data: {
      actorId,
      entityType: "TaxInvoice",
      entityId: "backfill",
      action: "UPDATE",
      after: result,
    },
  });
  return result;
}
