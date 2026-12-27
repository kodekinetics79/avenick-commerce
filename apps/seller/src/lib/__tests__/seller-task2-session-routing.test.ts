import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ local: vi.fn(), remote: vi.fn(), headers: vi.fn() }));
vi.mock("@avenick/auth", () => ({ createAuth: () => ({ auth: mocks.local, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@avenick/auth/remote-session", () => ({ resolveRemotePortalSession: mocks.remote }));
vi.mock("next/headers", () => ({ headers: mocks.headers }));
import { auth } from "../auth-instance";
import { createMiddleware } from "@avenick/auth/middleware";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.local.mockResolvedValue(null);
  mocks.remote.mockResolvedValue(null);
  mocks.headers.mockResolvedValue(new Headers({ cookie: "seller-session=fixture" }));
});

describe("Task 2 session resolution", () => {
  it("uses a local session without a remote request", async () => {
    const session = { user: { id: "seller", role: "SELLER_OWNER" } };
    mocks.local.mockResolvedValue(session);
    expect(await auth()).toBe(session);
    expect(mocks.remote).not.toHaveBeenCalled();
  });

  it.each([false, true])("resolves the seller portal fallback when local auth is unavailable (throws: %s)", async (throws) => {
    if (throws) mocks.local.mockRejectedValue(new Error("local decoder unavailable"));
    const session = { user: { id: "seller", role: "SELLER_STAFF" } };
    mocks.remote.mockResolvedValue(session);
    expect(await auth()).toBe(session);
    expect(mocks.remote).toHaveBeenCalledWith("seller", "seller-session=fixture");
  });

  it("returns no session when neither source authenticates", async () => {
    expect(await auth()).toBeNull();
  });
});

describe("Task 2 public and protected entry points", () => {
  const middleware = createMiddleware("seller", mocks.local);
  const request = (path: string) => new NextRequest(`http://localhost:13101${path}`);

  it.each(["/login", "/register", "/api/auth/register/seller"])("keeps %s public", async (path) => {
    const result = await middleware(request(path));
    expect(result.headers.get("x-middleware-next")).toBe("1");
    expect(mocks.local).not.toHaveBeenCalled();
  });

  it.each(["/pending", "/onboarding", "/forbidden", "/dashboard", "/register-private"])("protects %s and preserves its return path", async (path) => {
    const result = await middleware(request(`${path}?source=test`));
    const destination = new URL(result.headers.get("location")!);
    expect(destination.pathname).toBe("/login");
    expect(destination.searchParams.get("callbackUrl")).toBe(`${path}?source=test`);
  });

  it("keeps the login destination public for a revoked-role JWT", async () => {
    mocks.local.mockResolvedValue({ user: { id: "former-seller", role: "CONSUMER" } });
    const denial = await middleware(request("/pending"));
    const destination = new URL(denial.headers.get("location")!);
    expect(destination.pathname).toBe("/login");
    expect((await middleware(request(destination.pathname + destination.search))).headers.get("x-middleware-next")).toBe("1");
  });

  it("lets a seller JWT reach the durable page gate", async () => {
    mocks.local.mockResolvedValue({ user: { id: "seller", role: "SELLER_STAFF" } });
    expect((await middleware(request("/pending"))).headers.get("x-middleware-next")).toBe("1");
  });
});
