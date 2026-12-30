import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), record: vi.fn(), rateLimit: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  requireSellerActionPermission: mocks.authorize,
  ONBOARDING_SELLER_STATUSES: ["ACTIVE", "PENDING_REVIEW"],
}));
vi.mock("@avenick/database", () => ({
  SELLER_DOCUMENT_TYPES: ["TRADE_LICENSE", "OTHER"],
  documentExpiryRequired: (type: string) => type === "TRADE_LICENSE",
  recordSellerDocument: mocks.record,
}));
vi.mock("@avenick/auth/rate-limit", () => ({
  RATE_LIMITS: { sellerDocumentUpload: { name: "documents" } }, checkRateLimit: mocks.rateLimit,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next-intl/server", () => ({ getTranslations: vi.fn().mockResolvedValue((key: string) => key) }));
vi.mock("@avenick/observability", () => ({ log: { error: vi.fn() } }));
import { recordSellerDocumentAction } from "./actions";

const validInput = {
  type: "TRADE_LICENSE",
  fileKey: "private/sellers/cseller0001/documents/upload-aabbccddeeff.pdf",
  fileName: "Trade license.pdf", fileSize: 2048, mimeType: "application/pdf", expiryDate: "2027-01-01",
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-26T12:00:00Z"));
  vi.stubEnv("S3_ENDPOINT", "http://localhost:9000");
  vi.stubEnv("S3_BUCKET", "test");
  vi.stubEnv("S3_ACCESS_KEY", "test");
  vi.stubEnv("S3_SECRET_KEY", "test");
  mocks.authorize.mockResolvedValue({ seller: { id: "cseller0001" }, userId: "cowner0001" });
  mocks.rateLimit.mockResolvedValue({ ok: true });
  mocks.record.mockResolvedValue({ id: "cdocument0001", supersededIds: [] });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("seller document validation", () => {
  it.each(["2027-02-29", "2028-02-30", "2027-04-31", "2027-02-30"])("rejects impossible expiry %s", async (expiryDate) => {
    expect(await recordSellerDocumentAction({ ...validInput, expiryDate })).toEqual({ ok: false, error: "documentErrors.expiryInvalid" });
    expect(mocks.record).not.toHaveBeenCalled();
  });
  it("accepts a real leap day and permits pending seller document management", async () => {
    expect(await recordSellerDocumentAction({ ...validInput, expiryDate: "2028-02-29" })).toMatchObject({ ok: true });
    expect(mocks.authorize).toHaveBeenCalledWith("documents.manage", { allowedSellerStatuses: ["ACTIVE", "PENDING_REVIEW"] });
  });
  it.each([
    [{ fileKey: "private/sellers/foreign/documents/upload-aabbccddeeff.pdf" }, "foreignKey"],
    [{ fileKey: "public/sellers/cseller0001/products/upload-aabbccddeeff.pdf" }, "foreignKey"],
    [{ mimeType: "image/png" }, "typeMismatch"],
    [{ fileSize: 10485761 }, "tooLarge"],
    [{ expiryDate: "2026-12-25" }, "expiryNotFuture"],
  ])("refuses invalid upload metadata %j", async (input, error) => {
    expect(await recordSellerDocumentAction({ ...validInput, ...input })).toEqual({ ok: false, error: `documentErrors.${error}` });
    expect(mocks.record).not.toHaveBeenCalled();
  });
  it.each([null, undefined])("refuses a trade licence with no expiry date (%s)", async (expiryDate) => {
    expect(await recordSellerDocumentAction({ ...validInput, expiryDate })).toEqual({ ok: false, error: "documentErrors.expiryRequired" });
    expect(mocks.record).not.toHaveBeenCalled();
  });
  it("accepts another document type with no expiry date", async () => {
    expect(await recordSellerDocumentAction({ ...validInput, type: "OTHER", expiryDate: null })).toMatchObject({ ok: true });
  });
  it("fails closed without storage", async () => {
    vi.stubEnv("S3_SECRET_KEY", "");
    expect(await recordSellerDocumentAction(validInput)).toMatchObject({ ok: false, error: "documentErrors.uploadsDisabled" });
    expect(mocks.record).not.toHaveBeenCalled();
  });
});
