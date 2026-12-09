import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  getDocument: vi.fn(),
  resolveChannel: vi.fn(),
  throttle: vi.fn(),
  storageConfigured: vi.fn(),
  signGet: vi.fn(),
}));

vi.mock("@avenick/database", () => ({
  getApprovedPublicProductDocument: mocks.getDocument,
}));
vi.mock("@/lib/catalog-channel", () => ({ resolveCatalogChannel: mocks.resolveChannel }));
vi.mock("@/lib/catalog-throttle", () => ({ catalogThrottle: mocks.throttle }));
vi.mock("@avenick/utils/s3", () => ({
  isObjectStorageConfigured: mocks.storageConfigured,
  presignGetUrl: mocks.signGet,
}));

import { GET } from "./route";

const call = (url = "https://shop.avenick.test/api/products/helmet/documents/doc-1") =>
  GET(new NextRequest(url), { params: Promise.resolve({ slug: "helmet", id: "doc-1" }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.throttle.mockResolvedValue(null);
  mocks.resolveChannel.mockResolvedValue({ ok: true, channel: "B2C" });
  mocks.storageConfigured.mockReturnValue(true);
  mocks.signGet.mockReturnValue("https://objects.avenick.test/short-lived.pdf?signature=valid");
  mocks.getDocument.mockResolvedValue({
    id: "doc-1",
    sellerId: "seller-1",
    fileUrl: "https://cdn.avenick.test/documents/helmet.pdf",
    fileName: "helmet.pdf",
    type: "DATASHEET",
  });
});

describe("GET /api/products/[slug]/documents/[id]", () => {
  it("stops at the shared catalogue throttle", async () => {
    mocks.throttle.mockResolvedValue(
      NextResponse.json({ success: false, error: "slow down" }, { status: 429 }),
    );

    const response = await call();

    expect(response.status).toBe(429);
    expect(mocks.resolveChannel).not.toHaveBeenCalled();
    expect(mocks.getDocument).not.toHaveBeenCalled();
  });

  it("does not trust a B2B query flag without an active company context", async () => {
    mocks.resolveChannel.mockResolvedValue({
      ok: false,
      response: NextResponse.json(
        { success: false, error: "Active company account required for B2B pricing" },
        { status: 401 },
      ),
    });

    const response = await call(
      "https://shop.avenick.test/api/products/helmet/documents/doc-1?b2b=true",
    );

    expect(mocks.resolveChannel).toHaveBeenCalledWith(true);
    expect(response.status).toBe(401);
    expect(mocks.getDocument).not.toHaveBeenCalled();
  });

  it.each([
    ["B2C", false, ""],
    ["B2B", true, "?b2b=true"],
  ] as const)("queries only the eligible %s document projection", async (channel, wantsB2B, suffix) => {
    mocks.resolveChannel.mockResolvedValue({ ok: true, channel });

    const response = await call(
      `https://shop.avenick.test/api/products/helmet/documents/doc-1${suffix}`,
    );

    expect(mocks.resolveChannel).toHaveBeenCalledWith(wantsB2B);
    expect(mocks.getDocument).toHaveBeenCalledWith("helmet", "doc-1", channel);
    expect(response.status).toBe(307);
  });

  it("returns a private non-cacheable 404 when status, expiry, listing, seller, or channel eligibility rejects the document", async () => {
    mocks.getDocument.mockResolvedValue(null);

    const response = await call();

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: "Document not found",
    });
  });

  it.each(["", "not a URL", "javascript:alert(1)", "data:text/plain,secret", "http://cdn.avenick.test/file.pdf", "https://user:pass@cdn.avenick.test/file.pdf"])(
    "rejects an unsafe or unusable stored URL: %s",
    async (fileUrl) => {
      mocks.getDocument.mockResolvedValue({ id: "doc-1", fileUrl });

      const response = await call();

      expect(response.status).toBe(502);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("location")).toBeNull();
    },
  );

  it("allows an application-owned relative document URL", async () => {
    mocks.getDocument.mockResolvedValue({ id: "doc-1", sellerId: "seller-1", fileUrl: "/protected-files/helmet.pdf" });

    const response = await call();

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://shop.avenick.test/protected-files/helmet.pdf",
    );
  });

  it("mints a short-lived read URL for an approved private product-document key", async () => {
    const key = "private/sellers/seller-1/product-documents/upload-aabbccddeeff.pdf";
    mocks.getDocument.mockResolvedValue({ id: "doc-1", sellerId: "seller-1", fileUrl: key });

    const response = await call();

    expect(mocks.signGet).toHaveBeenCalledWith(key, { expiresIn: 60 });
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://objects.avenick.test/short-lived.pdf?signature=valid",
    );
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("refuses a private key outside the document seller's namespace", async () => {
    mocks.getDocument.mockResolvedValue({
      id: "doc-1",
      sellerId: "seller-1",
      fileUrl: "private/sellers/other/product-documents/upload-aabbccddeeff.pdf",
    });

    const response = await call();

    expect(response.status).toBe(502);
    expect(mocks.signGet).not.toHaveBeenCalled();
    expect(response.headers.get("location")).toBeNull();
  });

  it("fails closed when private object storage is unavailable", async () => {
    mocks.storageConfigured.mockReturnValue(false);
    mocks.getDocument.mockResolvedValue({
      id: "doc-1",
      sellerId: "seller-1",
      fileUrl: "private/sellers/seller-1/product-documents/upload-aabbccddeeff.pdf",
    });

    const response = await call();

    expect(response.status).toBe(502);
    expect(mocks.signGet).not.toHaveBeenCalled();
  });

  it("redirects to the approved URL without making the response publicly cacheable or sniffable", async () => {
    const response = await call();

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://cdn.avenick.test/documents/helmet.pdf",
    );
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });
});
