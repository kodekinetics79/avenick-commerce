import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findFirst: vi.fn() }));

vi.mock("../index", () => ({
  db: {
    productComplianceDocument: { findFirst: mocks.findFirst },
  },
}));

import { getApprovedPublicProductDocument } from "../services/products";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findFirst.mockResolvedValue(null);
});

describe("public product document eligibility", () => {
  it.each([
    [
      "B2C",
      { isPubliclyDiscoverable: true, isB2CEnabled: true },
    ],
    ["B2B", { isB2BEnabled: true }],
  ] as const)("pins approval, current validity, seller standing, and %s listing eligibility", async (channel, channelWhere) => {
    const startedAt = new Date();

    await getApprovedPublicProductDocument("helmet", "document-1", channel);

    const query = mocks.findFirst.mock.calls[0]![0];
    expect(query.select).toEqual({
      id: true,
      sellerId: true,
      fileUrl: true,
      fileName: true,
      type: true,
      reviewedFileUrl: true,
    });
    expect(query.where).toMatchObject({
      id: "document-1",
      status: "APPROVED",
      product: {
        slug: "helmet",
        status: "ACTIVE",
        deletedAt: null,
        seller: { is: { status: "ACTIVE", deletedAt: null } },
        ...channelWhere,
      },
    });
    expect(query.where.OR[0]).toEqual({ validUntil: null });
    const cutoff = query.where.OR[1].validUntil.gt as Date;
    expect(cutoff).toBeInstanceOf(Date);
    expect(cutoff.getTime()).toBeGreaterThanOrEqual(startedAt.getTime());
    expect(cutoff.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it("refuses to mint a URL after the approved object key is replaced", async () => {
    mocks.findFirst.mockResolvedValue({
      id: "document-1",
      sellerId: "seller-1",
      fileUrl: "private/sellers/seller-1/product-documents/replacement-aaaaaaaaaaaa.pdf",
      reviewedFileUrl: "private/sellers/seller-1/product-documents/reviewed-bbbbbbbbbbbb.pdf",
      fileName: "datasheet.pdf",
      type: "DATASHEET",
    });

    await expect(getApprovedPublicProductDocument("helmet", "document-1")).resolves.toBeNull();
  });

  it("returns an approved object while the reviewed key is still current", async () => {
    const approved = {
      id: "document-1",
      sellerId: "seller-1",
      fileUrl: "private/sellers/seller-1/product-documents/reviewed-bbbbbbbbbbbb.pdf",
      reviewedFileUrl: "private/sellers/seller-1/product-documents/reviewed-bbbbbbbbbbbb.pdf",
      fileName: "datasheet.pdf",
      type: "DATASHEET",
    };
    mocks.findFirst.mockResolvedValue(approved);

    const document = await getApprovedPublicProductDocument("helmet", "document-1");
    expect(document).toEqual(approved);
  });

  it("defaults to the public B2C boundary", async () => {
    await getApprovedPublicProductDocument("helmet", "document-1");

    expect(mocks.findFirst.mock.calls[0]![0].where.product).toMatchObject({
      isPubliclyDiscoverable: true,
      isB2CEnabled: true,
    });
  });
});
