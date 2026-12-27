import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), user: vi.fn(), seller: vi.fn(), membership: vi.fn(), rate: vi.fn() }));
vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("@avenick/database", async () => ({
  UserRole: { SELLER_OWNER: "SELLER_OWNER", SELLER_STAFF: "SELLER_STAFF" },
  DOCUMENT_UPLOAD_SELLER_STATUSES: ["ACTIVE", "PENDING_REVIEW"],
  db: { user: { findUnique: mocks.user }, sellerProfile: { findUnique: mocks.seller }, sellerMembership: { findUnique: mocks.membership } },
}));
vi.mock("@avenick/auth", async () => ({
  ...(await import("@avenick/auth/api")), SELLER_ROLES: ["SELLER_OWNER", "SELLER_STAFF"], checkRateLimit: mocks.rate,
}));
vi.mock("@avenick/observability", () => ({
  instrumentRequest: () => ({ ctx: { log: { error: vi.fn(), info: vi.fn() } }, finish: vi.fn() }),
  log: { error: vi.fn(), warn: vi.fn() },
}));
import { POST } from "./route";

const seller = { id: "cseller0001", userId: "cowner0001", status: "ACTIVE", deletedAt: null };
const valid = { purpose: "seller-document", filename: "license.pdf", contentType: "application/pdf", size: 1024 };
const call = (body: unknown = valid) => POST(new NextRequest("https://seller.test/api/uploads/presign", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
}), { params: Promise.resolve({}) });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("S3_ENDPOINT", "http://localhost:9000");
  vi.stubEnv("S3_BUCKET", "test");
  vi.stubEnv("S3_ACCESS_KEY", "test");
  vi.stubEnv("S3_SECRET_KEY", "test");
  mocks.auth.mockResolvedValue({ user: { id: seller.userId, role: "SELLER_OWNER" } });
  mocks.user.mockResolvedValue({ id: seller.userId, role: "SELLER_OWNER", status: "ACTIVE", deletedAt: null, sessionsValidAfter: null });
  mocks.seller.mockResolvedValue(seller);
  mocks.rate.mockResolvedValue({ ok: true });
});
afterEach(() => vi.unstubAllEnvs());

describe("seller upload purpose and permission matrix", () => {
  it.each([
    ["product-image", "catalog.manage", "public", "products", "image/png", "picture.png"],
    ["product-document", "catalog.manage", "private", "product-documents", "application/pdf", "data.pdf"],
    ["seller-document", "documents.manage", "private", "documents", "application/pdf", "license.pdf"],
  ])("issues %s only under the staff member's seller namespace", async (purpose, permission, visibility, folder, contentType, filename) => {
    mocks.user.mockResolvedValue({ id: "cstaff00001", role: "SELLER_STAFF", status: "ACTIVE", deletedAt: null, sessionsValidAfter: null });
    mocks.membership.mockResolvedValue({ isActive: true, permissions: [permission], seller });
    const response = await call({ ...valid, purpose, contentType, filename, sellerId: "foreign", key: "private/sellers/foreign/file.pdf" });
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data.key).toMatch(new RegExp(`^${visibility}/sellers/cseller0001/${folder}/[a-z0-9]+-[0-9a-f]{12}\\.`));
    expect(data.visibility).toBe(visibility);
    if (visibility === "private") expect(data.publicUrl).toBeNull();
    expect(new URL(data.url).searchParams.get("X-Amz-SignedHeaders")).toBe("content-length;content-type;host");
  });
  it.each([
    ["seller-document", "catalog.manage"], ["product-document", "documents.manage"], ["product-image", "documents.view"],
  ])("denies %s with only %s", async (purpose, permission) => {
    mocks.user.mockResolvedValue({ id: "cstaff00001", role: "SELLER_STAFF", status: "ACTIVE", deletedAt: null });
    mocks.membership.mockResolvedValue({ isActive: true, permissions: [permission], seller });
    expect((await call({ ...valid, purpose })).status).toBe(403);
  });
  it.each([
    ["PENDING_REVIEW", "seller-document", 200], ["PENDING_REVIEW", "product-document", 403], ["PENDING_REVIEW", "product-image", 403],
    ["SUSPENDED", "seller-document", 403], ["SUSPENDED", "product-document", 403], ["SUSPENDED", "product-image", 403],
  ])("handles %s / %s as %s", async (status, purpose, expected) => {
    mocks.seller.mockResolvedValue({ ...seller, status });
    expect((await call({ ...valid, purpose })).status).toBe(expected);
  });
  it.each([
    [{ purpose: "avatar" }, 400], [{ filename: "" }, 400], [{ filename: "x".repeat(256) }, 400],
    [{ filename: "script.svg", contentType: "image/svg+xml" }, 415], [{ contentType: "image/png" }, 415],
    [{ size: 0 }, 400], [{ size: -1 }, 400], [{ size: 1.5 }, 400], [{ size: 10485761 }, 413],
  ])("rejects invalid upload input %j", async (patch, status) => {
    expect((await call({ ...valid, ...patch })).status).toBe(status);
  });
  it("discards path segments in a filename without allowing a foreign namespace", async () => {
    const response = await call({ ...valid, filename: "../../foreign/file.pdf" });
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data.key).toMatch(/^private\/sellers\/cseller0001\/documents\/[a-z0-9]+-[0-9a-f]{12}\.pdf$/);
  });
  it("requires authentication", async () => {
    mocks.auth.mockResolvedValue(null);
    expect((await call()).status).toBe(401);
  });
  it("rechecks revoked membership", async () => {
    mocks.user.mockResolvedValue({ id: "cstaff00001", role: "SELLER_STAFF", status: "ACTIVE", deletedAt: null });
    mocks.membership.mockResolvedValue({ isActive: false, permissions: ["*"], seller });
    expect((await call()).status).toBe(403);
  });
  it("reports an authorization database outage as 500 rather than permission denial", async () => {
    mocks.seller.mockRejectedValue(new Error("database unavailable"));
    expect((await call()).status).toBe(500);
  });
  it("fails closed without storage and enforces the request budget", async () => {
    mocks.rate.mockResolvedValue({ ok: false });
    expect((await call()).status).toBe(429);
    vi.stubEnv("S3_SECRET_KEY", "");
    expect((await call()).status).toBe(503);
  });
});
