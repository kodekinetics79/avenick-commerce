import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  findUser: vi.fn(),
  findProduct: vi.fn(),
  fetchBackendJson: vi.fn(),
  revalidatePath: vi.fn(),
  locale: "en",
}));

vi.mock("next-intl/server", () => ({ getLocale: async () => mocks.locale }));

vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/backend", () => ({ fetchBackendJson: mocks.fetchBackendJson }));
vi.mock("@avenick/database", () => ({
  db: {
    user: { findUnique: mocks.findUser },
    product: { findFirst: mocks.findProduct },
  },
  PUBLIC_CATALOG_SELLER: { is: { deletedAt: null, status: "ACTIVE" } },
}));

import { decidePersonalRfq, submitPersonalRfq } from "../actions";

function signedIn() {
  mocks.auth.mockResolvedValue({ user: { id: "buyer_1" }, authAt: Math.floor(Date.now() / 1000) });
  mocks.findUser.mockResolvedValue({
    role: "COMPANY_BUYER",
    status: "ACTIVE",
    deletedAt: null,
    sessionsValidAfter: null,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.locale = "en";
  mocks.fetchBackendJson.mockResolvedValue({ id: "rfq_1" });
  vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
});

describe("personal RFQ actions", () => {
  it("returns Arabic validation and session feedback for the Arabic form", async () => {
    mocks.locale = "ar";
    signedIn();
    const data = new FormData();
    data.set("creationKey", "personal-action-retry");
    expect(await submitPersonalRfq({}, data)).toEqual({ error: "اختر من مورد واحد إلى ثلاثة موردين وتحقق من الصنف والكمية والمواعيد." });
    mocks.auth.mockResolvedValue(null);
    expect(await decidePersonalRfq({}, data)).toEqual({ error: "سجّل الدخول لتحديث عرض السعر." });
    expect(mocks.fetchBackendJson).not.toHaveBeenCalled();
  });
  it("creates a personal RFQ even for a company member, without company scope", async () => {
    signedIn();
    mocks.findProduct.mockResolvedValue({ id: "product_1", nameEn: "Industrial cable", sku: "CAB-1", moq: 12 });
    const data = new FormData();
    data.set("creationKey", "personal-action-retry");
    data.set("productId", "product_1");
    data.set("nameEn", "Forged product name");
    data.set("quantity", "25");
    data.set("currency", "SAR");
    data.set("inviteSellerIds", "seller_a");
    data.set("responseDueAt", new Date(Date.now() + 86400000).toISOString());
    data.set("awardByAt", new Date(Date.now() + 172800000).toISOString());

    await expect(submitPersonalRfq({}, data)).resolves.toEqual({ rfqId: "rfq_1" });
    expect(mocks.fetchBackendJson).toHaveBeenCalledWith("/api/v1/rfqs", expect.objectContaining({ method: "POST", headers: { "content-type": "application/json", "Idempotency-Key": "personal-action-retry" } }));
    const body = JSON.parse(mocks.fetchBackendJson.mock.calls[0]![1].body);
    expect(body).toMatchObject({
      currency: "SAR",
      inviteSellerIds: ["seller_a"],
      items: [expect.objectContaining({ productId: "product_1", nameEn: "Industrial cable", quantity: 25 })],
    });
    expect(body).not.toHaveProperty("companyId");
    expect(mocks.findProduct.mock.calls[0]![0].where).toMatchObject({
      id: "product_1",
      isPubliclyDiscoverable: true,
      seller: { is: { deletedAt: null, status: "ACTIVE" } },
    });
  });

  it("decides with buyer ownership only, never a company id", async () => {
    signedIn();
    const data = new FormData();
    data.set("creationKey", "personal-action-retry");
    data.set("rfqId", "rfq_1");
    data.set("expectedQuoteVersion", "2");
    data.set("decision", "ACCEPTED");

    await expect(decidePersonalRfq({}, data)).resolves.toEqual({ decided: "ACCEPTED" });
    expect(mocks.fetchBackendJson).toHaveBeenCalledWith(
      "/api/v1/rfqs/rfq_1/decision",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ decision: "ACCEPTED", expectedQuoteVersion: 2 }),
      }),
    );
  });

  it("passes the exact displayed supplier revision identity for a personal award", async () => {
    signedIn();
    const data = new FormData();
    data.set("creationKey", "personal-action-retry");
    data.set("rfqId", "rfq_1"); data.set("expectedQuoteVersion", "2"); data.set("decision", "ACCEPTED");
    data.set("quoteId", "quote_1"); data.set("expectedFingerprint", "a".repeat(64));
    await expect(decidePersonalRfq({}, data)).resolves.toEqual({ decided: "ACCEPTED" });
    expect(JSON.parse(mocks.fetchBackendJson.mock.calls[0]![1].body)).toEqual({ decision: "ACCEPTED", expectedQuoteVersion: 2, quoteId: "quote_1", expectedFingerprint: "a".repeat(64) });
  });

  it("does not create for a missing or inactive session", async () => {
    mocks.auth.mockResolvedValue(null);
    const data = new FormData();
    data.set("creationKey", "personal-action-retry");
    data.set("nameEn", "Cable");
    data.set("quantity", "2");
    data.set("currency", "AED");
    await expect(submitPersonalRfq({}, data)).resolves.toEqual({ error: "Sign in to request a quote." });
    expect(mocks.fetchBackendJson).not.toHaveBeenCalled();
  });
});
