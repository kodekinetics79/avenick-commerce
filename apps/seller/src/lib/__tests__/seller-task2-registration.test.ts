import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { TERMS_VERSION } from "@avenick/types/schemas";

const mocks = vi.hoisted(() => ({ register: vi.fn(), hash: vi.fn(), rate: vi.fn(), info: vi.fn(), error: vi.fn() }));
vi.mock("@avenick/database", () => ({
  registerSeller: mocks.register, hashSellerPassword: mocks.hash,
  isSellerRegistrationConflictError: (e: { name?: string }) => e?.name === "SellerRegistrationConflictError",
}));
vi.mock("@avenick/types", async () => await import("@avenick/types/schemas"));
vi.mock("@avenick/auth/rate-limit", async (original) => ({
  ...await original<typeof import("@avenick/auth/rate-limit")>(), checkRateLimit: mocks.rate,
}));
vi.mock("@avenick/observability", () => ({ log: { info: mocks.info, error: mocks.error } }));
import { POST } from "../../app/api/auth/register/seller/route";

const application = {
  businessNameEn: "Supplier", crNumber: "CR-12345", type: "DISTRIBUTOR", country: "AE", city: "Dubai",
  firstName: "Owner", lastName: "Person", email: "owner@test.invalid", password: "  Password1  ", language: "EN", acceptTerms: true,
};
const request = (body: unknown) => new NextRequest("http://localhost/api/auth/register/seller", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.rate.mockResolvedValue({ ok: true });
  mocks.hash.mockResolvedValue("password-hash");
  mocks.register.mockResolvedValue({ sellerId: "seller", userId: "owner" });
});

describe("Task 2 registration HTTP boundary", () => {
  it.each([
    ["businessNameEn", "  "], ["crNumber", "     "], ["city", "  "],
    ["firstName", "  "], ["lastName", "  "], ["crNumber", " 123 "], ["firstName", " A "],
    ["businessNameAr", " A "],
  ])("rejects %s that becomes invalid after persistence trimming", async (field, value) => {
    const response = await POST(request({ ...application, [field]: value }));
    expect(response.status).toBe(400);
    expect((await response.json()).fieldErrors[field]).toBeTruthy();
    expect(mocks.hash).not.toHaveBeenCalled();
    expect(mocks.register).not.toHaveBeenCalled();
  });

  it("normalizes profile fields without changing the password or permitting privilege input", async () => {
    const response = await POST(request({ ...application, businessNameEn: " Supplier ", city: " Dubai ", role: "ADMIN", status: "ACTIVE" }));
    expect(response.status).toBe(200);
    expect(mocks.hash).toHaveBeenCalledWith("  Password1  ");
    const input = mocks.register.mock.calls[0]![0];
    expect(input).toMatchObject({ businessNameEn: "Supplier", city: "Dubai", passwordHash: "password-hash" });
    expect(input).not.toHaveProperty("password");
    expect(input).not.toHaveProperty("role");
    expect(input).not.toHaveProperty("status");
    // The accepted version is the server's constant, never the applicant's.
    expect(TERMS_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(input.termsVersion).toBe(TERMS_VERSION);
  });

  it.each(["email", "phone"])("keeps %s collisions indistinguishable from a fresh application", async (field) => {
    const fresh = await POST(request(application));
    mocks.register.mockRejectedValue({ name: "SellerRegistrationConflictError", field });
    const collision = await POST(request(application));
    expect(collision.status).toBe(fresh.status);
    expect(await collision.json()).toEqual(await fresh.json());
    expect(mocks.hash).toHaveBeenCalledTimes(2);
    expect(mocks.hash.mock.invocationCallOrder[1]).toBeLessThan(mocks.register.mock.invocationCallOrder[1]!);
    expect(JSON.stringify(mocks.info.mock.calls)).not.toContain(application.email);
    expect(JSON.stringify(mocks.info.mock.calls)).not.toContain(application.password);
  });

  it("reports a public CR collision without echoing personal data", async () => {
    mocks.register.mockRejectedValue({ name: "SellerRegistrationConflictError", field: "crNumber" });
    const response = await POST(request(application));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ success: false, field: "crNumber" });
  });

  it.each([{ acceptTerms: false }, { password: "weak" }, { email: "invalid" }, { country: "XX" }])("rejects invalid schema input %j", async (invalid) => {
    expect((await POST(request({ ...application, ...invalid }))).status).toBe(400);
    expect(mocks.register).not.toHaveBeenCalled();
  });

  it("enforces throttling before hashing or writing", async () => {
    mocks.rate.mockResolvedValue({ ok: false, resetAt: Date.now() + 60_000 });
    const response = await POST(request(application));
    expect(response.status).toBe(429);
    expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(mocks.hash).not.toHaveBeenCalled();
    expect(mocks.register).not.toHaveBeenCalled();
  });

  it("rejects malformed and oversized JSON before hashing", async () => {
    const malformed = new NextRequest("http://localhost/api/auth/register/seller", { method: "POST", body: "{" });
    expect((await POST(malformed)).status).toBe(400);
    expect((await POST(request({ ...application, description: "x".repeat(33 * 1024) }))).status).toBe(413);
    expect(mocks.hash).not.toHaveBeenCalled();
  });

  it("does not expose unexpected persistence errors to the applicant", async () => {
    mocks.register.mockRejectedValue(new Error("private database error"));
    const response = await POST(request(application));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ success: false, error: "Registration failed" });
  });
});
