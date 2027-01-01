import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  detail: vi.fn(),
  update: vi.fn(),
  issue: vi.fn(),
  credit: vi.fn(),
  correct: vi.fn(),
  redraft: vi.fn(),
  reconcile: vi.fn(),
  submit: vi.fn(),
  log: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireSellerActionPermission: mocks.authorize }));
vi.mock("@avenick/database", async () => {
  const actual = await vi.importActual<typeof import("@avenick/database")>("@avenick/database");
  return {
    ZatcaError: actual.ZatcaError,
    getInvoiceDetail: mocks.detail,
    updateInvoiceDraft: mocks.update,
    issueInvoice: mocks.issue,
    issueCreditNote: mocks.credit,
    correctInvoice: mocks.correct,
    redraftOrder: mocks.redraft,
    reconcileCreditNotes: mocks.reconcile,
    submitDocument: mocks.submit,
  };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string, values?: object) => (values ? `${key} ${JSON.stringify(values)}` : key),
}));
vi.mock("@avenick/observability", () => ({ log: { error: mocks.log } }));

import { ZatcaError } from "@avenick/database";
import {
  checkAgainAction,
  correctAction,
  creditNoteAction,
  issueAction,
  retryCreditAction,
  sendAction,
  updateDraftAction,
} from "./actions";

const form = (input: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(input)) data.set(key, value);
  return data;
};
const id = { taxInvoiceId: "cinvoice001", supplierKey: "PLATFORM", actorId: "foreign" };
const session = { supplierKey: "cseller0001", actorId: "cstaff00001" };
const signedIn = () => ({
  session: { user: { id: "cstaff00001", role: "SELLER_STAFF" } },
  userId: "cstaff00001",
  userRole: "SELLER_STAFF",
  seller: { id: "cseller0001", userId: "cowner0001" },
});
const detail = (documents: string[] = ["doc-1"]) => ({
  orderId: "corder00001",
  documents: documents.map((documentId) => ({ id: documentId, status: "PENDING" })),
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.authorize.mockResolvedValue(signedIn());
  mocks.detail.mockResolvedValue(detail());
  mocks.issue.mockResolvedValue({ documentId: "doc-new" });
  mocks.credit.mockResolvedValue({ documentId: "doc-note" });
  mocks.correct.mockResolvedValue({ documentId: "doc-correction" });
  mocks.reconcile.mockResolvedValue([]);
  mocks.redraft.mockResolvedValue([]);
  mocks.submit.mockResolvedValue("REPORTED");
});

const everyAction = [
  () => updateDraftAction({}, form(id)),
  () => issueAction({}, form(id)),
  () => creditNoteAction({}, form({ ...id, reason: "Damaged" })),
  () => correctAction({}, form({ ...id, reason: "Wrong buyer" })),
  () => checkAgainAction({}, form(id)),
  () => retryCreditAction({}, form(id)),
  () => sendAction({}, form({ ...id, documentId: "doc-1" })),
];
const noChanges = () => {
  for (const service of [mocks.update, mocks.issue, mocks.credit, mocks.correct, mocks.redraft, mocks.reconcile, mocks.submit]) {
    expect(service).not.toHaveBeenCalled();
  }
};

describe("who may change an invoice", () => {
  it("refuses staff without settings.manage on the server", async () => {
    mocks.authorize.mockRejectedValue(new Error("Seller permission required: settings.manage"));
    for (const action of everyAction) expect(await action()).toEqual({ error: "errors.permission" });
    expect(mocks.authorize).toHaveBeenCalledWith("settings.manage");
    noChanges();
  });

  it("refuses a platform session on every action", async () => {
    mocks.authorize.mockResolvedValue({ ...signedIn(), session: { user: { id: "cadmin00001", role: "ADMIN" } } });
    for (const action of everyAction) expect(await action()).toEqual({ error: "errors.permission" });
    noChanges();
  });
});

describe("issuing", () => {
  it("signs as the session's supplier and actor, then sends the document", async () => {
    expect(await issueAction({}, form(id))).toEqual({ ok: "invoice.sent.accepted" });
    expect(mocks.issue).toHaveBeenCalledWith({ taxInvoiceId: "cinvoice001", ...session });
    expect(mocks.submit).toHaveBeenCalledWith("doc-new", { actor: session });
  });

  it("keeps the issued document when sending fails", async () => {
    mocks.submit.mockRejectedValue(new Error("network down"));
    expect(await issueAction({}, form(id))).toEqual({ ok: "invoice.sent.queued" });
  });

  it("says when the authority refused it", async () => {
    mocks.submit.mockResolvedValue("REJECTED");
    expect(await issueAction({}, form(id))).toEqual({ error: "invoice.sent.refused" });
  });

  it("shows why it could not be issued and sends nothing", async () => {
    mocks.issue.mockRejectedValue(new ZatcaError("NOT_FOUND", "Invoice not found"));
    expect((await issueAction({}, form(id))).error).toBeTruthy();
    expect(mocks.submit).not.toHaveBeenCalled();
  });
});

describe("credit notes and corrections", () => {
  const credit = { ...id, reason: "Damaged in transit", amount: "115.00", seen: "1", sourceId: "from-the-client" };

  it("makes the source id on the server, the same for a form sent twice", async () => {
    await creditNoteAction({}, form(credit));
    await creditNoteAction({}, form(credit));
    const [first, second] = mocks.credit.mock.calls.map((call) => call[0]);
    expect(first).toEqual({ taxInvoiceId: "cinvoice001", ...session, reason: "Damaged in transit", amount: "115.00", sourceId: first.sourceId });
    expect(first.sourceId).toMatch(/^ui-1-[0-9a-f]{16}$/);
    expect(second.sourceId).toBe(first.sourceId);
    expect(mocks.submit).toHaveBeenCalledWith("doc-note", { actor: session });
  });

  it("makes a different source id for another amount, and omits an empty amount", async () => {
    await creditNoteAction({}, form(credit));
    await creditNoteAction({}, form({ ...credit, amount: "" }));
    const [first, second] = mocks.credit.mock.calls.map((call) => call[0]);
    expect(second.sourceId).not.toBe(first.sourceId);
    expect(second.amount).toBeUndefined();
  });

  it("corrects and sends the correction note", async () => {
    await correctAction({}, form({ ...id, reason: "Wrong buyer" }));
    expect(mocks.correct).toHaveBeenCalledWith({ taxInvoiceId: "cinvoice001", ...session, reason: "Wrong buyer" });
    expect(mocks.submit).toHaveBeenCalledWith("doc-correction", { actor: session });
  });

  it("retries the refunds' notes as this person and sends only this invoice's documents", async () => {
    mocks.detail.mockResolvedValueOnce(detail()).mockResolvedValue(detail(["doc-1", "doc-note"]));
    mocks.reconcile.mockResolvedValue(["doc-note", "doc-of-the-platform"]);
    expect(await retryCreditAction({}, form(id))).toEqual({ ok: "invoice.sent.accepted" });
    expect(mocks.reconcile).toHaveBeenCalledWith("corder00001", session, { retry: true });
    expect(mocks.submit.mock.calls).toEqual([["doc-note", { actor: session }]]);
  });

  it.each(["refundOwed", "cancellationOwed"])("says why when a retry still made nothing (%s)", async (owed) => {
    mocks.detail.mockResolvedValue({ ...detail(), [owed]: true, holdReason: "A credit note could not be issued" });
    expect((await retryCreditAction({}, form(id))).error).toBeTruthy();
    expect(mocks.submit).not.toHaveBeenCalled();
  });
});

describe("acting only on the supplier's own invoice", () => {
  beforeEach(() => {
    mocks.detail.mockRejectedValue(new ZatcaError("NOT_FOUND", "Invoice not found"));
  });

  it("checks ownership before redrafting, retrying or sending", async () => {
    for (const action of [checkAgainAction, retryCreditAction]) expect((await action({}, form(id))).error).toBeTruthy();
    expect((await sendAction({}, form({ ...id, documentId: "doc-1" }))).error).toBeTruthy();
    expect(mocks.detail).toHaveBeenCalledWith("cinvoice001", { supplierKey: "cseller0001" });
    noChanges();
  });
});

describe("checking a held draft again and sending", () => {
  it("redrafts the order of this invoice", async () => {
    await checkAgainAction({}, form(id));
    expect(mocks.redraft).toHaveBeenCalledWith("corder00001");
  });

  it("sends only a document of this invoice", async () => {
    expect((await sendAction({}, form({ ...id, documentId: "doc-of-another" }))).error).toBeTruthy();
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(await sendAction({}, form({ ...id, documentId: "doc-1" }))).toEqual({ ok: "invoice.sent.accepted" });
    expect(mocks.submit).toHaveBeenCalledWith("doc-1", { actor: session });
  });
});

describe("editing a draft", () => {
  const blankBuyer = Object.fromEntries(
    ["name", "vatNumber", "idScheme", "idValue", "street", "additionalStreet", "buildingNumber", "plotIdentification", "district", "city", "postalZone", "region", "countryCode"].map(
      (field) => [`buyer.${field}`, ""],
    ),
  );
  const filled = { ...blankBuyer, "buyer.name": "Example Buyer", "buyer.street": "Example Street", "buyer.city": "Riyadh", "buyer.countryCode": "SA" };
  const draft = { ...id, supplyDate: "2026-12-30", purchaseOrderRef: "PO-1", paymentTerms: "", notes: "Note" };

  it("saves the supply date as that day in Riyadh and leaves an unchanged buyer alone", async () => {
    await updateDraftAction({}, form({ ...draft, ...filled, buyerBefore: JSON.stringify(filled) }));
    expect(mocks.update).toHaveBeenCalledWith({
      taxInvoiceId: "cinvoice001",
      ...session,
      patch: { supplyDate: new Date("2026-12-30T09:00:00.000Z"), purchaseOrderRef: "PO-1", paymentTerms: null, notes: "Note" },
    });
  });

  it("saves a changed buyer", async () => {
    await updateDraftAction({}, form({ ...draft, ...filled, "buyer.vatNumber": "399999999900003", buyerBefore: JSON.stringify(filled) }));
    expect(mocks.update.mock.calls[0]![0].patch.buyerDetails).toEqual({
      name: "Example Buyer",
      vatNumber: "399999999900003",
      id: undefined,
      address: {
        street: "Example Street",
        additionalStreet: "",
        buildingNumber: "",
        plotIdentification: "",
        district: "",
        city: "Riyadh",
        postalZone: "",
        region: "",
        countryCode: "SA",
      },
    });
  });

  it("goes back to the account's details when the buyer is cleared", async () => {
    await updateDraftAction({}, form({ ...draft, ...blankBuyer, buyerBefore: JSON.stringify(filled) }));
    expect(mocks.update.mock.calls[0]![0].patch.buyerDetails).toBeNull();
  });

  it("refuses a date that is not a date", async () => {
    expect((await updateDraftAction({}, form({ ...draft, supplyDate: "30/12/2026" }))).error).toBeTruthy();
    noChanges();
  });
});
