import { afterEach, describe, expect, it, vi } from "vitest";
import { signInWithCredentials } from "../client";

describe("relative credentials sign-in", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps CSRF and credential requests on the current deployment origin", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ csrfToken: "csrf-test" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ url: "https://production.example/" }), { status: 200 }));
    vi.stubGlobal("fetch", request);

    await expect(signInWithCredentials("buyer@example.test", "test-only-secret", "/orders"))
      .resolves.toEqual({ ok: true, error: undefined });

    expect(request).toHaveBeenNthCalledWith(1, "/api/auth/csrf", expect.any(Object));
    expect(request).toHaveBeenNthCalledWith(
      2,
      "/api/auth/callback/credentials",
      expect.objectContaining({ method: "POST", credentials: "same-origin" }),
    );
  });

  it("surfaces an Auth.js credential error without redirecting across origins", async () => {
    vi.stubGlobal("fetch", vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ csrfToken: "csrf-test" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ url: "https://production.example/login?error=CredentialsSignin" }), { status: 200 })));

    await expect(signInWithCredentials("buyer@example.test", "wrong", "/orders"))
      .resolves.toEqual({ ok: false, error: "CredentialsSignin" });
  });
  it("refreshes CSRF once if a concurrent session request replaced the initial cookie", async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(Response.json({ csrfToken: "first" }))
      .mockResolvedValueOnce(Response.json({ url: "/login?error=MissingCSRF" }))
      .mockResolvedValueOnce(Response.json({ csrfToken: "replacement" }))
      .mockResolvedValueOnce(Response.json({ url: "/dashboard" }));
    vi.stubGlobal("fetch", request);
    await expect(signInWithCredentials("admin@example.test", "test-only", "/dashboard")).resolves.toMatchObject({ ok: true });
    expect(request).toHaveBeenCalledTimes(4);
    expect(request.mock.calls[1]![1].body.get("csrfToken")).toBe("first");
    expect(request.mock.calls[3]![1].body.get("csrfToken")).toBe("replacement");
  });

  it("bounds CSRF recovery and never retries credential or rate-limit refusals", async () => {
    for (const error of ["MissingCSRF", "CredentialsSignin", "AccessDenied"]) {
      const request = vi.fn(async (url: string) => Response.json(url.endsWith("/csrf") ? { csrfToken: "fresh" } : { url: `/login?error=${error}` }));
      vi.stubGlobal("fetch", request);
      await expect(signInWithCredentials("admin@example.test", "test-only")).resolves.toMatchObject({ ok: false, error });
      expect(request).toHaveBeenCalledTimes(error === "MissingCSRF" ? 4 : 2);
    }
  });

});
