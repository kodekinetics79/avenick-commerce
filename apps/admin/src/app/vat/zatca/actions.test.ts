import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  log: vi.fn(),
  limit: vi.fn(),
  saveTaxProfile: vi.fn(),
  startOnboarding: vi.fn(),
  resumeOnboarding: vi.fn(),
  disconnectUnit: vi.fn(),
  submitDocument: vi.fn(),
  verifyTaxProfile: vi.fn(),
  getInvoiceDetail: vi.fn(),
  issueInvoice: vi.fn(),
  issueCreditNote: vi.fn(),
  correctInvoice: vi.fn(),
  redraftOrder: vi.fn(),
  reconcileCreditNotes: vi.fn(),
  updateInvoiceDraft: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getCurrentAdmin: mocks.admin }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@avenick/auth/rate-limit", () => ({ checkRateLimit: mocks.limit, RATE_LIMITS: { zatcaOnboarding: "zatcaOnboarding" } }));
vi.mock("@avenick/observability", () => ({ log: { error: mocks.log } }));
vi.mock("@avenick/database", async () => {
  const actual = await vi.importActual<typeof import("@avenick/database")>("@avenick/database");
  const { admin: _admin, log: _log, limit: _limit, ...services } = mocks;
  return { ZatcaError: actual.ZatcaError, PLATFORM_SUPPLIER_KEY: actual.PLATFORM_SUPPLIER_KEY, ...services };
});
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const { withZatcaMessages } = await import("@avenick/utils/zatca-messages");
  const own = (await import("../../../../messages/en.json")).default;
  const messages = { ...own, adminZatca: withZatcaMessages(own.adminZatca, "en") as typeof own.adminZatca };
  return { getTranslations: async (namespace: "adminZatca") => createTranslator({ locale: "en", messages, namespace }) };
});

import { ZatcaError } from "@avenick/database";
import {
  connectUnitAction,
  disconnectUnitAction,
  resumeUnitAction,
  retryDocumentAction,
  savePlatformProfileAction,
  verifyProfileAction,
} from "./actions";
import {
  checkAgainAction,
  correctAction,
  creditNoteAction,
  issueAction,
  retryCreditAction,
  sendAction,
  updateDraftAction,
} from "./invoices/actions";

const EVERY_ACTION = {
  savePlatformProfileAction,
  connectUnitAction,
  resumeUnitAction,
  disconnectUnitAction,
  retryDocumentAction,
  verifyProfileAction,
  issueAction,
  creditNoteAction,
  correctAction,
  checkAgainAction,
  retryCreditAction,
  sendAction,
  updateDraftAction,
};
const SERVICES = [
  "saveTaxProfile", "startOnboarding", "resumeOnboarding", "disconnectUnit", "submitDocument", "verifyTaxProfile",
  "getInvoiceDetail", "issueInvoice", "issueCreditNote", "correctInvoice", "redraftOrder", "reconcileCreditNotes", "updateInvoiceDraft",
] as const;

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};
const everything = {
  taxInvoiceId: "inv-1", documentId: "doc-1", supplierKey: "seller-1", environment: "PRODUCTION", otp: "123456",
  vatStatus: "REGISTERED", residency: "KSA", reason: "Entered in error",
};
const PLATFORM = { supplierKey: "PLATFORM" };
const notHere = () => new ZatcaError("NOT_FOUND", "Invoice not found");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.admin.mockResolvedValue({ userId: "admin-1", role: "ADMIN" });
  mocks.limit.mockResolvedValue({ ok: true });
  mocks.getInvoiceDetail.mockResolvedValue({ orderId: "order-1", documents: [{ id: "doc-1" }], refundOwed: false, cancellationOwed: false, holdReason: null });
  mocks.issueInvoice.mockResolvedValue({ documentId: "doc-1" });
  mocks.issueCreditNote.mockResolvedValue({ documentId: "doc-2" });
  mocks.correctInvoice.mockResolvedValue({ documentId: "doc-3" });
  mocks.submitDocument.mockResolvedValue("REPORTED");
  mocks.reconcileCreditNotes.mockResolvedValue([]);
  mocks.saveTaxProfile.mockResolvedValue({ issues: [], noteIds: [] });
  mocks.startOnboarding.mockResolvedValue({ status: "ACTIVE", unit: {} });
  mocks.resumeOnboarding.mockResolvedValue({ status: "ACTIVE", unit: {} });
});

describe("without the administrator's permission", () => {
  it.each(Object.entries(EVERY_ACTION))("%s does nothing", async (_name, action) => {
    mocks.admin.mockResolvedValue(null);
    await expect(action({}, form(everything))).resolves.toEqual({ error: "You do not have permission to do this." });
    for (const service of SERVICES) expect(mocks[service], service).not.toHaveBeenCalled();
    expect(mocks.limit).not.toHaveBeenCalled();
  });
});

describe("the platform's own unit and profile", () => {
  it("saves the platform profile as the administrator, with no seller's agreement to give", async () => {
    await expect(savePlatformProfileAction({}, form({ ...everything, legalNameEn: "Example Platform", thirdPartyAccepted: "on" }))).resolves.toHaveProperty("ok");
    const [supplierKey, input, actorId] = mocks.saveTaxProfile.mock.calls[0]!;
    expect([supplierKey, actorId]).toEqual(["PLATFORM", "admin-1"]);
    expect(input).toMatchObject({ legalNameEn: "Example Platform", autoIssueSimplified: false });
    expect(input).not.toHaveProperty("thirdPartyAccepted");
  });

  it("connects, resumes and disconnects only the platform's unit, whatever the form names", async () => {
    await connectUnitAction({}, form(everything));
    await resumeUnitAction({}, form(everything));
    await disconnectUnitAction({}, form(everything));
    const unit = { supplierKey: "PLATFORM", environment: "PRODUCTION", actorId: "admin-1" };
    expect(mocks.startOnboarding).toHaveBeenCalledWith({ ...unit, otp: "123456", replaceActive: false });
    expect(mocks.resumeOnboarding).toHaveBeenCalledWith(unit);
    expect(mocks.disconnectUnit).toHaveBeenCalledWith(unit);
    expect(mocks.limit).toHaveBeenCalledWith("zatcaOnboarding", "PLATFORM");
  });

  it("resumes only within the same attempt limit", async () => {
    mocks.limit.mockResolvedValue({ ok: false });
    await expect(resumeUnitAction({}, form(everything))).resolves.toEqual({ error: "Too many attempts. Wait an hour and try again." });
    expect(mocks.limit).toHaveBeenCalledWith("zatcaOnboarding", "PLATFORM");
    expect(mocks.resumeOnboarding).not.toHaveBeenCalled();
  });

  it("takes a 6-digit code only, within the attempt limit", async () => {
    await expect(connectUnitAction({}, form({ ...everything, otp: "12345" }))).resolves.toEqual({ error: "The one-time code is 6 digits." });
    mocks.limit.mockResolvedValue({ ok: false });
    await expect(connectUnitAction({}, form(everything))).resolves.toEqual({ error: "Too many attempts. Wait an hour and try again." });
    expect(mocks.startOnboarding).not.toHaveBeenCalled();
  });

  it("never repeats or logs the one-time code when connecting fails", async () => {
    mocks.startOnboarding.mockRejectedValue(new Error("request with otp 123456 failed"));
    const answer = await connectUnitAction({}, form(everything));
    expect(answer.error).toBeTruthy();
    expect(JSON.stringify(answer)).not.toContain("123456");
    expect(mocks.log).toHaveBeenCalled();
    expect(JSON.stringify(mocks.log.mock.calls)).not.toContain("123456");
  });
});

describe("the queue and seller profiles", () => {
  it("retries a document of any supplier without naming a person", async () => {
    await expect(retryDocumentAction({}, form({ documentId: "doc-9" }))).resolves.toEqual({ ok: expect.any(String) });
    expect(mocks.submitDocument.mock.calls).toEqual([
      ["doc-9", { actor: { actorId: "admin-1", platformAdmin: true } }],
    ]);
  });

  it("says when the authority refused a retried document", async () => {
    mocks.submitDocument.mockResolvedValue("REJECTED");
    await expect(retryDocumentAction({}, form({ documentId: "doc-9" }))).resolves.toEqual({ error: expect.any(String) });
  });

  it("checks a seller's profile as the administrator", async () => {
    const updatedAt = "2026-12-01T10:00:00.000Z";
    await expect(verifyProfileAction({}, form({ supplierKey: "seller-1", updatedAt }))).resolves.toEqual({ ok: expect.any(String) });
    // The check is of what was on the screen, so the version read goes with it.
    expect(mocks.verifyTaxProfile).toHaveBeenCalledWith("seller-1", "admin-1", new Date(updatedAt));
  });

  it.each(["", "yesterday"])("refuses a check that does not say which version was read (%j)", async (updatedAt) => {
    await expect(verifyProfileAction({}, form({ supplierKey: "seller-1", updatedAt }))).resolves.toHaveProperty("error");
    expect(mocks.verifyTaxProfile).not.toHaveBeenCalled();
  });

  it("says when the profile changed after it was shown", async () => {
    mocks.verifyTaxProfile.mockRejectedValue(new ZatcaError("CONFLICT", "The tax profile changed after it was shown; check it again"));
    await expect(verifyProfileAction({}, form({ supplierKey: "seller-1", updatedAt: "2026-12-01T10:00:00.000Z" }))).resolves.toEqual({
      error: "The tax profile changed after it was shown; check it again",
    });
  });

  it.each(["PLATFORM", "PLATFORM:seller-1", "", "a b"])("refuses to check %j as a seller", async (supplierKey) => {
    const updatedAt = "2026-12-01T10:00:00.000Z";
    await expect(verifyProfileAction({}, form({ supplierKey, updatedAt }))).resolves.toHaveProperty("error");
    expect(mocks.verifyTaxProfile).not.toHaveBeenCalled();
  });
});

describe("invoices", () => {
  // The services refuse another supplier's invoice to the platform's key; a seller key would be trusted as the seller.
  it("only ever signs as the platform, so a seller's invoice cannot be issued, corrected or credited", async () => {
    mocks.issueInvoice.mockRejectedValue(notHere());
    mocks.issueCreditNote.mockRejectedValue(notHere());
    mocks.correctInvoice.mockRejectedValue(notHere());
    mocks.updateInvoiceDraft.mockRejectedValue(notHere());
    for (const action of [issueAction, creditNoteAction, correctAction, updateDraftAction]) {
      await expect(action({}, form(everything))).resolves.toEqual({ error: "Invoice not found." });
    }
    for (const service of [mocks.issueInvoice, mocks.issueCreditNote, mocks.correctInvoice, mocks.updateInvoiceDraft]) {
      expect(service).toHaveBeenCalledTimes(1);
      expect(service.mock.calls[0]![0]).toMatchObject({ ...PLATFORM, taxInvoiceId: "inv-1", actorId: "admin-1" });
    }
    expect(mocks.submitDocument).not.toHaveBeenCalled();
  });

  it("does not redraft, reconcile or send through an invoice that is not the platform's", async () => {
    mocks.getInvoiceDetail.mockRejectedValue(notHere());
    for (const action of [checkAgainAction, retryCreditAction, sendAction]) {
      await expect(action({}, form(everything))).resolves.toEqual({ error: "Invoice not found." });
    }
    for (const call of mocks.getInvoiceDetail.mock.calls) expect(call).toEqual(["inv-1", PLATFORM]);
    expect(mocks.redraftOrder).not.toHaveBeenCalled();
    expect(mocks.reconcileCreditNotes).not.toHaveBeenCalled();
    expect(mocks.submitDocument).not.toHaveBeenCalled();
  });

  it("reconciles as the platform and sends only a document of the opened invoice", async () => {
    await retryCreditAction({}, form(everything));
    // Own invoices only: an administrator's retry must not sign or hold a seller's note.
    expect(mocks.reconcileCreditNotes).toHaveBeenCalledWith("order-1", { ...PLATFORM, actorId: "admin-1" }, { ownOnly: true, retry: true });
    await expect(sendAction({}, form({ ...everything, documentId: "doc-other" }))).resolves.toEqual({ error: "Document not found." });
    expect(mocks.submitDocument).not.toHaveBeenCalled();
    await sendAction({}, form(everything));
    expect(mocks.submitDocument).toHaveBeenCalledWith("doc-1", {
      actor: { actorId: "admin-1", supplierKey: "PLATFORM" },
    });
  });

  it("saves the buyer's address and supply date a delivery invoice needs, then issues and sends it", async () => {
    await updateDraftAction({}, form({
      taxInvoiceId: "inv-1", supplyDate: "2026-12-01", "buyer.name": "Example Buyer Co", "buyer.street": "Example Street",
      "buyer.city": "Riyadh", buyerBefore: "{}",
    }));
    const { patch } = mocks.updateInvoiceDraft.mock.calls[0]![0];
    expect(patch.supplyDate).toEqual(new Date("2026-12-01T12:00:00+03:00"));
    expect(patch.buyerDetails).toMatchObject({ name: "Example Buyer Co", address: { street: "Example Street", city: "Riyadh" } });
    await expect(issueAction({}, form({ taxInvoiceId: "inv-1" }))).resolves.toEqual({ ok: expect.any(String) });
    expect(mocks.submitDocument).toHaveBeenCalledWith("doc-1", {
      actor: { actorId: "admin-1", supplierKey: "PLATFORM" },
    });
  });

  it("refuses a supply date that is not a date and an invoice id that is not one", async () => {
    await expect(updateDraftAction({}, form({ taxInvoiceId: "inv-1", supplyDate: "2026-02-30" }))).resolves.toEqual({
      error: "The supply date is not a date.",
    });
    await expect(issueAction({}, form({ taxInvoiceId: "../inv" }))).resolves.toHaveProperty("error");
    expect(mocks.updateInvoiceDraft).not.toHaveBeenCalled();
    expect(mocks.issueInvoice).not.toHaveBeenCalled();
  });
});
