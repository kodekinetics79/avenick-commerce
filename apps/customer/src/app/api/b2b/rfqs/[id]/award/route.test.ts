import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ context: vi.fn(), award: vi.fn(), log: vi.fn() }));
vi.mock("@/lib/b2b-server", () => ({ getServerB2BContext: mocks.context }));
vi.mock("@avenick/database", () => ({ acceptSupplierQuote: mocks.award }));
vi.mock("@avenick/observability", () => ({ log: { error: mocks.log } }));
import { POST } from "./route";

const rfqId = "crfq0000000000000001";
const quoteId = "cquote00000000000001";
const fingerprint = "a".repeat(64);
const request = (body: unknown = { quoteId, expectedFingerprint: fingerprint }) =>
  POST(new Request("https://customer.test/api/b2b/rfqs/" + rfqId + "/award", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ id: rfqId }) });

describe("supplier award response boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.context.mockResolvedValue({ userId: "buyer", companyId: "company" });
    mocks.award.mockResolvedValue({ quote: { id: quoteId }, purchaseOrder: { id: "po", poNumber: "PO-1", status: "PENDING_APPROVAL" } });
  });
  it.each([
    "Database connection failed at private-db.internal:5432",
    "Supplier quote not found in private-db.internal",
    "Current authority required by private-db.internal",
  ])("redacts unexpected diagnostics: %s", async (message) => {
    mocks.award.mockRejectedValue(new Error(message));
    const response = await request();
    expect(await response.json()).toEqual({ success: false, error: "Supplier quote could not be awarded" });
    expect(response.status).toBe(500);
  });
  it.each([
    ["Supplier quote not found", 404],
    ["Only a company admin may award another buyer's RFQ", 403],
    ["An active current company membership is required", 403],
    ["Current company role required: COMPANY_ADMIN or COMPANY_BUYER", 403],
    ["This RFQ is no longer open for a supplier award", 409],
    ["This supplier quote has expired", 409],
  ])("preserves the known refusal %s", async (message, status) => {
    mocks.award.mockRejectedValue(new Error(message));
    const response = await request();
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ success: false, error: message });
  });
  it("derives company and actor from the session and returns the bounded PO result", async () => {
    const response = await request({ quoteId, expectedFingerprint: fingerprint, companyId: "foreign", actorId: "foreign" });
    expect(response.status).toBe(200);
    expect(mocks.award).toHaveBeenCalledWith({ rfqId, quoteId, expectedFingerprint: fingerprint, companyId: "company", actorId: "buyer", deliverySiteId: undefined });
    expect(await response.json()).toEqual({ success: true, data: { quoteId, purchaseOrder: { id: "po", poNumber: "PO-1", status: "PENDING_APPROVAL" } } });
  });
  it("passes a selected site with session-derived ownership to the transaction boundary", async () => {
    const deliverySiteId = "csite000000000000001";
    expect((await request({ quoteId, expectedFingerprint: fingerprint, deliverySiteId })).status).toBe(200);
    expect(mocks.award).toHaveBeenCalledWith({ rfqId, quoteId, expectedFingerprint: fingerprint, companyId: "company", actorId: "buyer", deliverySiteId });
    mocks.award.mockRejectedValue(new Error("Delivery site not found for this company"));
    const response = await request({ quoteId, expectedFingerprint: fingerprint, deliverySiteId });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ success: false, error: "Delivery site not found for this company" });
  });
  it("denies a missing company context and malformed input before persistence", async () => {
    mocks.context.mockResolvedValue(null);
    expect((await request()).status).toBe(401);
    expect(mocks.award).not.toHaveBeenCalled();
    mocks.context.mockResolvedValue({ userId: "buyer", companyId: "company" });
    expect((await request({ quoteId, expectedFingerprint: "invalid" })).status).toBe(400);
    expect(mocks.award).not.toHaveBeenCalled();
  });
});
