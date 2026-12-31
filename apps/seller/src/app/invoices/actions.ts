"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import {
  ZatcaError,
  correctInvoice,
  getInvoiceDetail,
  issueCreditNote,
  issueInvoice,
  reconcileCreditNotes,
  redraftOrder,
  submitDocument,
  updateInvoiceDraft,
} from "@avenick/database";
import { buyerPatch, creditSourceId, supplyDay } from "@avenick/utils/zatca-form";
import { invoicingActor, type InvoicingActor } from "@/lib/invoicing-access";
import { failureState, field, type InvoicingState } from "@/lib/invoicing-failure";
import { zatcaText, type ZatcaTranslator } from "@avenick/utils/zatca-text";

/**
 * Every action acts as the session's own supplier. A form names only an invoice;
 * the services, or `getInvoiceDetail` here, refuse one that is not theirs.
 */
async function run(
  formData: FormData,
  action: string,
  work: (t: ZatcaTranslator, actor: InvoicingActor, taxInvoiceId: string) => Promise<InvoicingState>,
): Promise<InvoicingState> {
  const t = (await getTranslations("sellerInvoicing")) as unknown as ZatcaTranslator;
  const actor = await invoicingActor();
  if ("refused" in actor) return { error: t("errors.permission") };
  const taxInvoiceId = field(formData, "taxInvoiceId");
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(taxInvoiceId)) return { error: t("errors.invalid") };
  try {
    return await work(t, actor, taxInvoiceId);
  } catch (error) {
    return failureState(t, error, action);
  } finally {
    // Also after a refusal: it may have changed why the draft is held.
    revalidatePath("/invoices", "layout");
  }
}

/** Sends what was just signed. A failure to send never undoes the signing: the document stays queued. */
async function send(t: ZatcaTranslator, documentIds: string[]): Promise<InvoicingState> {
  const outcomes: string[] = [];
  for (const documentId of documentIds) {
    try {
      outcomes.push(await submitDocument(documentId));
    } catch {
      outcomes.push("PENDING");
    }
  }
  if (outcomes.includes("REJECTED")) return { error: t("invoice.sent.refused") };
  const accepted = outcomes.every((status) => status === "REPORTED" || status === "CLEARED");
  return { ok: t(accepted ? "invoice.sent.accepted" : "invoice.sent.queued") };
}

export async function issueAction(_: InvoicingState, formData: FormData): Promise<InvoicingState> {
  return run(formData, "issueInvoice", async (t, { supplierKey, actorId }, taxInvoiceId) => {
    const { documentId } = await issueInvoice({ taxInvoiceId, supplierKey, actorId });
    return send(t, [documentId]);
  });
}

export async function creditNoteAction(_: InvoicingState, formData: FormData): Promise<InvoicingState> {
  return run(formData, "creditNote", async (t, { supplierKey, actorId }, taxInvoiceId) => {
    const reason = field(formData, "reason");
    const amount = field(formData, "amount") || undefined;
    const sourceId = creditSourceId(field(formData, "seen"), amount, reason);
    const { documentId } = await issueCreditNote({ taxInvoiceId, supplierKey, actorId, reason, amount, sourceId });
    return send(t, [documentId]);
  });
}

export async function correctAction(_: InvoicingState, formData: FormData): Promise<InvoicingState> {
  return run(formData, "correctInvoice", async (t, { supplierKey, actorId }, taxInvoiceId) => {
    const { documentId } = await correctInvoice({ taxInvoiceId, supplierKey, actorId, reason: field(formData, "reason") });
    return send(t, [documentId]);
  });
}

export async function checkAgainAction(_: InvoicingState, formData: FormData): Promise<InvoicingState> {
  return run(formData, "checkAgain", async (t, { supplierKey }, taxInvoiceId) => {
    const { orderId } = await getInvoiceDetail(taxInvoiceId, { supplierKey });
    await redraftOrder(orderId);
    return { ok: t("invoice.checkedAgain") };
  });
}

export async function retryCreditAction(_: InvoicingState, formData: FormData): Promise<InvoicingState> {
  return run(formData, "retryCredit", async (t, { supplierKey, actorId }, taxInvoiceId) => {
    const { orderId } = await getInvoiceDetail(taxInvoiceId, { supplierKey });
    const made = await reconcileCreditNotes(orderId, { supplierKey, actorId }, { retry: true });
    const after = await getInvoiceDetail(taxInvoiceId, { supplierKey });
    // Only this invoice's notes: the order may also carry the platform's.
    const mine = made.filter((id) => after.documents.some((document) => document.id === id));
    if (mine.length) return send(t, mine);
    if (!after.refundOwed && !after.cancellationOwed) return { ok: t("invoice.retried") };
    return { error: [t("invoice.stillOwed"), after.holdReason && zatcaText(t, after.holdReason)].filter(Boolean).join(" ") };
  });
}

export async function sendAction(_: InvoicingState, formData: FormData): Promise<InvoicingState> {
  return run(formData, "sendDocument", async (t, { supplierKey }, taxInvoiceId) => {
    const documentId = field(formData, "documentId");
    const { documents } = await getInvoiceDetail(taxInvoiceId, { supplierKey });
    if (!documents.some((document) => document.id === documentId)) return { error: t("service.documentNotFound") };
    return send(t, [documentId]);
  });
}

export async function updateDraftAction(_: InvoicingState, formData: FormData): Promise<InvoicingState> {
  return run(formData, "updateDraft", async (t, { supplierKey, actorId }, taxInvoiceId) => {
    const buyerDetails = buyerPatch(formData);
    const supplyDate = supplyDay(field(formData, "supplyDate"));
    if (supplyDate === undefined) throw new ZatcaError("INVALID", "The supply date is not a date");
    await updateInvoiceDraft({
      taxInvoiceId,
      supplierKey,
      actorId,
      patch: {
        supplyDate,
        purchaseOrderRef: field(formData, "purchaseOrderRef") || null,
        paymentTerms: field(formData, "paymentTerms") || null,
        notes: field(formData, "notes") || null,
        ...(buyerDetails === undefined ? {} : { buyerDetails }),
      },
    });
    return { ok: t("invoice.draftSaved") };
  });
}
