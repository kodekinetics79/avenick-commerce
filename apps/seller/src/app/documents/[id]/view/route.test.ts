import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), user: vi.fn(), seller: vi.fn(), membership: vi.fn(), document: vi.fn() }));
vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("@avenick/database", () => ({
  DOCUMENT_UPLOAD_SELLER_STATUSES: ["ACTIVE", "PENDING_REVIEW"],
  db: {
    user: { findUnique: mocks.user }, sellerProfile: { findUnique: mocks.seller },
    sellerMembership: { findUnique: mocks.membership }, sellerDocument: { findFirst: mocks.document },
  },
}));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
import { GET } from "./route";

const seller = { id: "cseller0001", userId: "cowner0001", status: "ACTIVE", deletedAt: null };
const key = "private/sellers/cseller0001/documents/upload-aabbccddeeff.pdf";
const call = (id = "cdocument0001") => GET(new Request("https://seller.test/documents/view"), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("S3_ENDPOINT", "http://localhost:9000");
  vi.stubEnv("S3_BUCKET", "test");
  vi.stubEnv("S3_ACCESS_KEY", "test");
  vi.stubEnv("S3_SECRET_KEY", "test");
  mocks.auth.mockResolvedValue({ user: { id: seller.userId, role: "SELLER_OWNER" } });
  mocks.user.mockResolvedValue({ id: seller.userId, role: "SELLER_OWNER", status: "ACTIVE", deletedAt: null });
  mocks.seller.mockResolvedValue(seller);
  mocks.document.mockImplementation(async ({ where }) => where.id === "cdocument0001" && where.sellerId === seller.id ? { fileUrl: key } : null);
});
afterEach(() => vi.unstubAllEnvs());

describe("private seller document viewing", () => {
  it.each(["ACTIVE", "PENDING_REVIEW"])("permits the current %s owner with a short-lived no-store redirect", async (status) => {
    mocks.seller.mockResolvedValue({ ...seller, status });
    const response = await call();
    expect(response.status).toBe(302);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe(`/test/${key}`);
    expect(Number(location.searchParams.get("X-Amz-Expires"))).toBeLessThanOrEqual(300);
  });
  it.each(["SUSPENDED", "REJECTED"])("denies a %s seller before reading storage keys", async (status) => {
    mocks.seller.mockResolvedValue({ ...seller, status });
    await expect(call()).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.document).not.toHaveBeenCalled();
  });
  it("refuses a tampered document ID and scopes the database query to the current seller", async () => {
    await expect(call("cforeign0001")).rejects.toThrow("404");
    expect(mocks.document).toHaveBeenCalledWith({ where: { id: "cforeign0001", sellerId: seller.id }, select: { fileUrl: true } });
  });
  it.each(["documents.view", "documents.manage"])("permits active staff with %s", async (permission) => {
    mocks.user.mockResolvedValue({ id: "cstaff00001", role: "SELLER_STAFF", status: "ACTIVE", deletedAt: null });
    mocks.membership.mockResolvedValue({ isActive: true, permissions: [permission], seller });
    expect((await call()).status).toBe(302);
  });
  it("rechecks revoked staff permission at download time", async () => {
    mocks.user.mockResolvedValue({ id: "cstaff00001", role: "SELLER_STAFF", status: "ACTIVE", deletedAt: null });
    mocks.membership.mockResolvedValue({ isActive: true, permissions: ["catalog.manage"], seller });
    expect((await call()).status).toBe(403);
    expect(mocks.document).not.toHaveBeenCalled();
  });
  it.each([
    "private/sellers/foreign/documents/upload-aabbccddeeff.pdf",
    "private/sellers/cseller0001/documents/../file.pdf",
    "private/sellers/cseller0001/documents/upload-aabbccddeeff.html",
    "http://legacy.test/license.pdf",
    "https://user:password@legacy.test/license.pdf",
    "https://",
    "javascript:alert(1)",
  ])("refuses unsafe stored location %s", async (fileUrl) => {
    mocks.document.mockResolvedValue({ fileUrl });
    const response = await call();
    expect(response.status).toBe(409);
    expect(response.headers.get("location")).toBeNull();
  });
  it("retains credential-free HTTPS legacy links", async () => {
    mocks.document.mockResolvedValue({ fileUrl: "https://legacy.test/license.pdf" });
    expect((await call()).headers.get("location")).toBe("https://legacy.test/license.pdf");
  });
  it("fails closed when private storage is unconfigured", async () => {
    vi.stubEnv("S3_SECRET_KEY", "");
    expect((await call()).status).toBe(503);
  });
});
