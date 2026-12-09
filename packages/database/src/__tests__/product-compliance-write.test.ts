import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ transaction: vi.fn(), authorize: vi.fn(), lock: vi.fn() }));

vi.mock("../index", () => ({
  db: { $transaction: mocks.transaction },
}));
vi.mock("../services/checkout-invariants", () => ({
  requireCurrentSellerActor: mocks.authorize,
  lockProductCommercialRows: mocks.lock,
}));

import { recordProductComplianceDocument } from "../services/product-compliance";

const input = {
  productId: "product-1",
  sellerId: "seller-1",
  actorId: "owner-1",
  type: "DATASHEET" as const,
  fileKey: "private/sellers/seller-1/product-documents/upload-aabbccddeeff.pdf",
  fileName: "Pump data sheet.pdf",
  fileSize: 1240,
  mimeType: "application/pdf",
  issuingBody: "Avenick demo manufacturer",
  certificateNo: "DS-PUMP-2026",
  validFrom: new Date("2026-01-01T00:00:00.000Z"),
  validUntil: new Date("2027-01-01T00:00:00.000Z"),
  countries: ["AE", "SA"] as const,
};

let tx: ReturnType<typeof makeTx>;

function makeTx() {
  return {
    $executeRaw: vi.fn(),
    user: { findUnique: vi.fn() },
    product: {
      findFirst: vi.fn().mockResolvedValue({ id: input.productId }),
    },
    productComplianceDocument: {
      create: vi.fn().mockResolvedValue({ id: "document-1", status: "PENDING_REVIEW" }),
    },
    auditLog: { create: vi.fn().mockResolvedValue({ id: "audit-1" }) },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  tx = makeTx();
  mocks.authorize.mockResolvedValue({ id: input.actorId });
  mocks.transaction.mockImplementation(async (work: (client: typeof tx) => Promise<unknown>) => work(tx));
});

describe("recordProductComplianceDocument", () => {
  it("records an owned product document as pending review with an audit trail", async () => {
    const result = await recordProductComplianceDocument(input);

    expect(mocks.authorize).toHaveBeenCalledWith(tx, "owner-1", "seller-1", "catalog.manage");
    expect(mocks.lock).toHaveBeenCalledWith(tx, ["product-1"]);
    expect(tx.product.findFirst).toHaveBeenCalledWith({
      where: { id: "product-1", sellerId: "seller-1", deletedAt: null },
      select: { id: true },
    });
    expect(tx.productComplianceDocument.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        productId: "product-1",
        sellerId: "seller-1",
        type: "DATASHEET",
        fileUrl: input.fileKey,
        fileName: "Pump data sheet.pdf",
        status: "PENDING_REVIEW",
        countries: ["AE", "SA"],
      }),
      select: { id: true, status: true },
    });
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        actorId: "owner-1",
        sellerId: "seller-1",
        entityType: "ProductComplianceDocument",
        entityId: "document-1",
        action: "CREATE",
        after: expect.objectContaining({ source: "SELLER_PRODUCT_EDITOR", status: "PENDING_REVIEW" }),
      }),
    });
    expect(result).toEqual({ id: "document-1", status: "PENDING_REVIEW" });
  });

  it("refuses a key outside the owning seller product-document namespace before starting a transaction", async () => {
    await expect(
      recordProductComplianceDocument({
        ...input,
        fileKey: "private/sellers/other/product-documents/upload-aabbccddeeff.pdf",
      }),
    ).rejects.toThrow("Only files uploaded through the product editor can be recorded");
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("does not create a document when the product is not owned by the seller", async () => {
    tx.product.findFirst.mockResolvedValue(null);

    await expect(recordProductComplianceDocument(input)).rejects.toThrow("Product not found");

    expect(tx.productComplianceDocument.create).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });
});
