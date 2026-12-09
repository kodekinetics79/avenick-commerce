import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  record: vi.fn(),
  rateLimit: vi.fn(),
  revalidate: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireSellerActionPermission: mocks.authorize }));
vi.mock("@avenick/database", () => ({
  PRODUCT_DOCUMENT_TYPES: ["DATASHEET", "ISO_CERTIFICATE", "OTHER"],
  recordProductComplianceDocument: mocks.record,
}));
vi.mock("@avenick/auth/rate-limit", () => ({
  RATE_LIMITS: { sellerDocumentUpload: { name: "documents" } },
  checkRateLimit: mocks.rateLimit,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next-intl/server", () => ({
  getTranslations: vi.fn().mockResolvedValue((key: string) => key),
}));
vi.mock("@avenick/observability", () => ({ log: { error: vi.fn() } }));

import { recordProductDocumentAction } from "./actions";

const validInput = {
  productId: "cproduct0001",
  type: "DATASHEET",
  fileKey: "private/sellers/cseller0001/product-documents/upload-aabbccddeeff.pdf",
  fileName: "Pump data sheet.pdf",
  fileSize: 2048,
  mimeType: "application/pdf",
  issuingBody: "Manufacturer",
  certificateNo: "DS-2026",
  validFrom: "2026-01-01",
  validUntil: "2027-01-01",
  countries: ["AE", "SA"],
};

beforeEach(() => {
  vi.clearAllMocks();
  process.env.S3_ENDPOINT = "http://localhost:9000";
  process.env.S3_BUCKET = "avenick";
  process.env.S3_ACCESS_KEY = "test";
  process.env.S3_SECRET_KEY = "test";
  mocks.authorize.mockResolvedValue({ seller: { id: "cseller0001" }, userId: "cowner0001" });
  mocks.rateLimit.mockResolvedValue({ ok: true });
  mocks.record.mockResolvedValue({ id: "cdocument0001", status: "PENDING_REVIEW" });
});

describe("recordProductDocumentAction", () => {
  it("records validated upload metadata against the authenticated seller", async () => {
    const result = await recordProductDocumentAction(validInput);

    expect(result).toEqual({ ok: true, documentId: "cdocument0001" });
    expect(mocks.record).toHaveBeenCalledWith(expect.objectContaining({
      productId: "cproduct0001",
      sellerId: "cseller0001",
      actorId: "cowner0001",
      type: "DATASHEET",
      fileKey: validInput.fileKey,
      countries: ["AE", "SA"],
      validUntil: new Date("2027-01-01T00:00:00.000Z"),
    }));
  });

  it("rejects a key from another seller before persistence", async () => {
    const result = await recordProductDocumentAction({
      ...validInput,
      fileKey: "private/sellers/other/product-documents/upload-aabbccddeeff.pdf",
    });

    expect(result).toEqual({ ok: false, error: "productDocuments.errors.foreignKey" });
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it("rejects an invalid validity range", async () => {
    const result = await recordProductDocumentAction({
      ...validInput,
      validFrom: "2027-01-01",
      validUntil: "2026-01-01",
    });

    expect(result).toEqual({ ok: false, error: "productDocuments.errors.validityRange" });
    expect(mocks.record).not.toHaveBeenCalled();
  });
});
