"use server";

import { revalidatePath } from "next/cache";
import {
  PLATFORM_SUPPLIER_KEY,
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
import type { ActionState } from "@avenick/ui/invoicing/action-form";
import { buyerPatch, creditSourceId, supplyDay } from "@avenick/utils/zatca-form";
import { zatcaText, type ZatcaTranslator } from "@avenick/utils/zatca-text";
import { getCurrentAdmin } from "@/lib/auth";
import { RECORD_ID, failureState, field, sentState, zatcaTranslator } from "../failure";

/**
 * The administrator acts here for the platform only. Every call names the
 * platform's own supplier key, so the services, or `getInvoiceDetail` here,
 * refuse a seller's invoice. A seller's key must never be passed with an
 * administrator's id: the services would trust it as the seller.
 */
async function run(
  formData: FormData,
  action: string,
  work: (t: ZatcaTranslator, person: { supplierKey: string; actorId: string }, taxInvoiceId: string) => Promise<ActionState>,
): Promise<ActionState> {
  const t = await zatcaTranslator();
  const admin = await getCurrentAdmin();
  if (!admin) return { error: t("errors.permission") };
  const taxInvoiceId = field(formData, "taxInvoiceId");
  if (!RECORD_ID.test(taxInvoiceId)) return { error: t("errors.invalid") };
  try {
    return await work(t, { supplierKey: PLATFORM_SUPPLIER_KEY, actorId: admin.userId }, taxInvoiceId);
  } catch (error) {
    return failureState(t, error, action);
  } finally {
    // Also after a refusal: it may have changed why the draft is held.
    revalidatePath("/vat", "layout");
  }
}

/** Sends what was just signed. A failure to send never undoes the signing: the document stays queued. */
async function send(
  t: ZatcaTranslator,
  person: { supplierKey: string; actorId: string },
  documentIds: string[],
): Promise<ActionState> {
  const outcomes: string[] = [];
  for (const documentId of documentIds) {
    try {
      outcomes.push(await submitDocument(documentId, {
        actor: { actorId: person.actorId, supplierKey: person.supplierKey },
      }));
    } catch {
      outcomes.push("PENDING");
    }
  }
  return sentState(t, outcomes);
}

export async function issueAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return run(formData, "issueInvoice", async (t, person, taxInvoiceId) => {
    const { documentId } = await issueInvoice({ taxInvoiceId, ...person });
    return send(t, person, [documentId]);
  });
}

export async function creditNoteAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return run(formData, "creditNote", async (t, person, taxInvoiceId) => {
    const reason = field(formData, "reason");
    const amount = field(formData, "amount") || undefined;
    const sourceId = creditSourceId(field(formData, "seen"), amount, reason);
    const { documentId } = await issueCreditNote({ taxInvoiceId, ...person, reason, amount, sourceId });
    return send(t, person, [documentId]);
  });
}

export async function correctAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return run(formData, "correctInvoice", async (t, person, taxInvoiceId) => {
    const { documentId } = await correctInvoice({ taxInvoiceId, ...person, reason: field(formData, "reason") });
    return send(t, person, [documentId]);
  });
}

export async function checkAgainAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return run(formData, "checkAgain", async (t, { supplierKey }, taxInvoiceId) => {
    const { orderId } = await getInvoiceDetail(taxInvoiceId, { supplierKey });
    await redraftOrder(orderId);
    return { ok: t("invoice.checkedAgain") };
  });
}

export async function retryCreditAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return run(formData, "retryCredit", async (t, person, taxInvoiceId) => {
    const scope = { supplierKey: person.supplierKey };
    const { orderId } = await getInvoiceDetail(taxInvoiceId, scope);
    // The order also carries the sellers' invoices: leave those to the sellers.
    const made = await reconcileCreditNotes(orderId, person, { ownOnly: true, retry: true });
    const after = await getInvoiceDetail(taxInvoiceId, scope);
    // Send only this invoice's notes, not another platform invoice's on the same order.
    const mine = made.filter((id) => after.documents.some((document) => document.id === id));
    if (mine.length) return send(t, person, mine);
    if (!after.refundOwed && !after.cancellationOwed) return { ok: t("invoice.retried") };
    return { error: [t("invoice.stillOwed"), after.holdReason && zatcaText(t, after.holdReason)].filter(Boolean).join(" ") };
  });
}

export async function sendAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return run(formData, "sendDocument", async (t, person, taxInvoiceId) => {
    const documentId = field(formData, "documentId");
    const { documents } = await getInvoiceDetail(taxInvoiceId, { supplierKey: person.supplierKey });
    if (!documents.some((document) => document.id === documentId)) return { error: t("service.documentNotFound") };
    return send(t, person, [documentId]);
  });
}

export async function updateDraftAction(_: ActionState, formData: FormData): Promise<ActionState> {
  return run(formData, "updateDraft", async (t, person, taxInvoiceId) => {
    const buyerDetails = buyerPatch(formData);
    const supplyDate = supplyDay(field(formData, "supplyDate"));
    if (supplyDate === undefined) throw new ZatcaError("INVALID", "The supply date is not a date");
    await updateInvoiceDraft({
      taxInvoiceId,
      ...person,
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
