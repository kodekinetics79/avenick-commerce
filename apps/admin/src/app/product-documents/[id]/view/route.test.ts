import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  find: vi.fn(),
  configured: vi.fn(),
  sign: vi.fn(),
  portal: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAdminSession: mocks.authorize }));
vi.mock("@avenick/database", () => ({
  db: { productComplianceDocument: { findUnique: mocks.find } },
}));
vi.mock("@avenick/utils/s3", () => ({
  isObjectStorageConfigured: mocks.configured,
  presignGetUrl: mocks.sign,
}));
vi.mock("@avenick/utils/portal-config", () => ({ portalUrl: mocks.portal }));

import { GET } from "./route";

const id = "cdocument0001";
const call = () => GET(new Request("https://admin.avenick.test") as never, { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.authorize.mockResolvedValue({ userId: "cadmin000001" });
  mocks.configured.mockReturnValue(true);
  mocks.sign.mockReturnValue("https://objects.avenick.test/private.pdf?signature=short");
  mocks.portal.mockReturnValue("https://shop.avenick.test/catalog/demo/datasheets/pump.pdf");
});

describe("admin product-document view", () => {
  it("checks the current admin session before reading a document", async () => {
    mocks.find.mockResolvedValue(null);

    await expect(call()).rejects.toThrow("404");

    expect(mocks.authorize).toHaveBeenCalledTimes(1);
    expect(mocks.authorize.mock.invocationCallOrder[0]).toBeLessThan(mocks.find.mock.invocationCallOrder[0]!);
  });

  it("presigns only a private key inside the owning seller namespace", async () => {
    const key = "private/sellers/cseller0001/product-documents/upload-aabbccddeeff.pdf";
    mocks.find.mockResolvedValue({ sellerId: "cseller0001", fileUrl: key });

    const response = await call();

    expect(mocks.sign).toHaveBeenCalledWith(key, { expiresIn: 60 });
    expect(response.status).toBe(302);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("refuses a private key belonging to another seller", async () => {
    mocks.find.mockResolvedValue({
      sellerId: "cseller0001",
      fileUrl: "private/sellers/other/product-documents/upload-aabbccddeeff.pdf",
    });

    const response = await call();

    expect(response.status).toBe(409);
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(response.headers.get("location")).toBeNull();
  });

  it("routes application-owned demo documents through the customer portal", async () => {
    mocks.find.mockResolvedValue({ sellerId: "cseller0001", fileUrl: "/catalog/demo/datasheets/pump.pdf" });

    const response = await call();

    expect(mocks.portal).toHaveBeenCalledWith("customer", "/catalog/demo/datasheets/pump.pdf");
    expect(response.headers.get("location")).toBe("https://shop.avenick.test/catalog/demo/datasheets/pump.pdf");
  });

  it("fails closed when private storage is unavailable", async () => {
    mocks.configured.mockReturnValue(false);
    mocks.find.mockResolvedValue({
      sellerId: "cseller0001",
      fileUrl: "private/sellers/cseller0001/product-documents/upload-aabbccddeeff.pdf",
    });

    const response = await call();

    expect(response.status).toBe(503);
    expect(mocks.sign).not.toHaveBeenCalled();
  });

  it.each(["http://files.avenick.test/pump.pdf", "javascript:alert(1)", "https://user:pass@files.avenick.test/pump.pdf", "not a URL"])(
    "refuses an unsafe legacy URL: %s",
    async (fileUrl) => {
      mocks.find.mockResolvedValue({ sellerId: "cseller0001", fileUrl });

      const response = await call();

      expect(response.status).toBe(409);
      expect(response.headers.get("location")).toBeNull();
    },
  );
});
