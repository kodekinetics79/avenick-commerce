import { afterEach, describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Session } from "next-auth";
import {
  createMiddleware,
  MAX_ADMIN_CATALOG_IMPORT_BYTES,
  MAX_MUTATION_BYTES,
} from "../middleware";
import { UserRole } from "@avenick/database";

function makeSession(role: UserRole): Session {
  return {
    user: { id: "u1", email: "t@example.test", role } as Session["user"],
    expires: new Date(Date.now() + 60_000).toISOString(),
  };
}

const anon = async () => null;
const as = (role: UserRole) => async () => makeSession(role);

const req = (path: string) => new NextRequest(`http://localhost${path}`);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("portal middleware — anonymous access", () => {
  it("lets the admin's scheduled ZATCA run reach its own secret check, and nothing beside it", async () => {
    const admin = createMiddleware("admin", anon);
    const through = await admin(req("/api/cron/zatca"));
    expect(through!.status).toBe(200);
    expect(through!.headers.get("location")).toBeNull();
    for (const path of ["/api/cron", "/api/cron/zatca/more", "/api/cron/zatca2", "/api/cron/other"]) {
      expect((await admin(req(path)))!.status).toBe(401);
    }
    for (const portal of ["customer", "seller"] as const) {
      expect((await createMiddleware(portal, anon)(req("/api/cron/zatca")))!.status).toBe(401);
    }
  });
  it("opens sourcing guides only on the customer portal without weakening private prefixes", async () => {
    const customer = createMiddleware("customer", anon);
    for (const path of ["/guides", "/guides/industrial-rfq-checklist", "/guides/feed.xml"]) {
      expect((await customer(req(path)))!.status).toBe(200);
    }
    expect((await customer(req("/guides-admin")))!.status).toBe(307);
    expect((await createMiddleware("seller", anon)(req("/guides")))!.status).toBe(307);
    expect((await customer(req("/account")))!.status).toBe(307);
  });
  it("redirects anonymous page requests to /login", async () => {
    const mw = createMiddleware("admin", anon);
    const res = await mw(req("/users"));
    expect(res!.status).toBe(307);
    expect(res!.headers.get("location")).toContain("/login");
  });

  it("lets the scheduler reach the bank-transfer expiry route and nothing beside it", async () => {
    const mw = createMiddleware("admin", anon);
    expect((await mw(req("/api/cron/expire-bank-transfers")))!.status).toBe(200);
    for (const path of ["/api/cron", "/api/cron/other", "/api/cron/expire-bank-transfers-now", "/payments"]) {
      expect((await mw(req(path)))!.status).not.toBe(200);
    }
    expect((await createMiddleware("seller", anon)(req("/api/cron/expire-bank-transfers")))!.status).toBe(401);
  });

  it("returns 401 JSON (not a redirect) for anonymous API requests", async () => {
    const mw = createMiddleware("admin", anon);
    const res = await mw(req("/api/admin/users"));
    expect(res!.status).toBe(401);
    const body = await res!.json();
    expect(body).toEqual({ success: false, error: "Authentication required" });
  });

  it("lets health, readiness and status probes through unauthenticated", async () => {
    const mw = createMiddleware("seller", anon);
    for (const path of ["/api/health", "/api/ready", "/api/status"]) {
      const res = await mw(req(path));
      expect(res!.status).toBe(200);
      expect(res!.headers.get("location")).toBeNull();
    }
  });

  it("keeps the customer catalog APIs and payment webhook public", async () => {
    const mw = createMiddleware("customer", anon);
    for (const path of [
      "/api/products",
      "/api/products/some-slug",
      "/api/categories",
      "/api/search/suggest?q=cable",
      "/api/payments/webhook",
    ]) {
      const res = await mw(req(path));
      expect(res!.status, path).toBe(200);
    }
  });

  it("lets only the signed ERP ingress prefix reach admin route authentication", async () => {
    const mw = createMiddleware("admin", anon);
    expect((await mw(req("/api/integrations/inbound/ERP")))!.status).toBe(200);
    expect((await mw(req("/api/integrations")))!.status).toBe(401);
    expect((await mw(req("/api/integrations/inboundness")))!.status).toBe(401);
  });

  it("does not leak the customer /products public rule into the seller portal", async () => {
    const mw = createMiddleware("seller", anon);
    const res = await mw(req("/products/123"));
    expect(res!.status).toBe(307);
    expect(res!.headers.get("location")).toContain("/login");
  });
});

describe("portal middleware — cross-portal role isolation", () => {
  it("blocks a consumer from the admin portal API with 403 JSON", async () => {
    const mw = createMiddleware("admin", as(UserRole.CONSUMER));
    const res = await mw(req("/api/admin/users"));
    expect(res!.status).toBe(403);
    expect((await res!.json()).error).toBe("Insufficient permissions");
  });

  it("blocks a seller from admin pages with a redirect", async () => {
    const mw = createMiddleware("admin", as(UserRole.SELLER_OWNER));
    const res = await mw(req("/dashboard"));
    expect(res!.status).toBe(307);
    expect(res!.headers.get("location")).toContain("error=forbidden");
  });

  it("blocks an admin from the seller portal", async () => {
    const mw = createMiddleware("seller", as(UserRole.ADMIN));
    const res = await mw(req("/dashboard"));
    expect(res!.status).toBe(307);
  });

  it("admits the matching role", async () => {
    const mw = createMiddleware("admin", as(UserRole.SUPER_ADMIN));
    const res = await mw(req("/dashboard"));
    expect(res!.status).toBe(200);
    expect(res!.headers.get("location")).toBeNull();
  });

  it("admits company roles to the customer portal", async () => {
    const mw = createMiddleware("customer", as(UserRole.COMPANY_BUYER));
    const res = await mw(req("/b2b"));
    expect(res!.status).toBe(200);
  });

  it("verifies a backend-issued cookie when local JWT decoding is unavailable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              user: { id: "u1", email: "buyer@example.test", role: UserRole.COMPANY_BUYER },
              expires: new Date(Date.now() + 60_000).toISOString(),
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      ),
    );
    const request = new NextRequest("http://localhost/b2b", {
      headers: { cookie: "avenick.customer.session-token=render-signed-token" },
    });
    const mw = createMiddleware("customer", anon);

    const res = await mw(request);

    expect(res!.status).toBe(200);
  });
});

describe("portal middleware — mutation origin", () => {
  it("rejects a declared oversized mutation before route or session work", async () => {
    const auth = vi.fn(async () => makeSession(UserRole.SUPER_ADMIN));
    const mw = createMiddleware("admin", auth);
    const request = new NextRequest("https://admin.avenick.test/api/admin/catalog/import", {
      method: "POST",
      headers: {
        "content-length": String(MAX_MUTATION_BYTES + 1),
        host: "admin.avenick.test",
        origin: "https://admin.avenick.test",
      },
    });

    const res = await mw(request);

    expect(res.status).toBe(413);
    expect(auth).not.toHaveBeenCalled();
  });

  it("admits the exact bounded admin catalog-import route up to its documented 8 MB limit", async () => {
    const mw = createMiddleware("admin", as(UserRole.SUPER_ADMIN));
    const request = new NextRequest("https://admin.avenick.test/api/pilot/catalog-import", {
      method: "POST",
      headers: {
        "content-length": String(MAX_MUTATION_BYTES + 1),
        host: "admin.avenick.test",
        origin: "https://admin.avenick.test",
        "sec-fetch-site": "same-origin",
      },
    });

    expect((await mw(request)).status).toBe(200);
  });

  it("still rejects catalog imports above the route's 8 MB limit", async () => {
    const auth = vi.fn(async () => makeSession(UserRole.SUPER_ADMIN));
    const mw = createMiddleware("admin", auth);
    const request = new NextRequest("https://admin.avenick.test/api/pilot/catalog-import", {
      method: "POST",
      headers: {
        "content-length": String(MAX_ADMIN_CATALOG_IMPORT_BYTES + 1),
        host: "admin.avenick.test",
        origin: "https://admin.avenick.test",
      },
    });

    const response = await mw(request);
    expect(response.status).toBe(413);
    expect(auth).not.toHaveBeenCalled();
  });

  it("does not extend the 8 MB exception to another portal or a similar path", async () => {
    for (const [portal, path] of [
      ["customer", "/api/pilot/catalog-import"],
      ["admin", "/api/pilot/catalog-import-copy"],
    ] as const) {
      const mw = createMiddleware(portal, anon);
      const response = await mw(new NextRequest(`https://${portal}.avenick.test${path}`, {
        method: "POST",
        headers: { "content-length": String(MAX_MUTATION_BYTES + 1) },
      }));
      expect(response.status, `${portal}:${path}`).toBe(413);
    }
  });

  it("rejects a browser cross-site mutation before route execution", async () => {
    const mw = createMiddleware("admin", as(UserRole.SUPER_ADMIN));
    const request = new NextRequest("https://admin.avenick.test/api/admin/users/u1/status", {
      method: "PATCH",
      headers: {
        host: "admin.avenick.test",
        origin: "https://attacker.example",
        "sec-fetch-site": "cross-site",
      },
    });

    const res = await mw(request);

    expect(res!.status).toBe(403);
    expect(await res!.json()).toEqual({ success: false, error: "Invalid request origin" });
  });

  it("admits a same-origin browser mutation", async () => {
    const mw = createMiddleware("seller", as(UserRole.SELLER_OWNER));
    const request = new NextRequest("https://seller.avenick.test/api/seller/rfqs/r1/quotes", {
      method: "POST",
      headers: {
        host: "seller.avenick.test",
        origin: "https://seller.avenick.test",
        "sec-fetch-site": "same-origin",
      },
    });

    expect((await mw(request))!.status).toBe(200);
  });

  it("uses the edge-normalised forwarded host behind a proxy", async () => {
    const mw = createMiddleware("admin", as(UserRole.ADMIN));
    const request = new NextRequest("http://internal-runtime/api/admin/users/u1/status", {
      method: "PATCH",
      headers: {
        host: "internal-runtime",
        "x-forwarded-host": "admin.avenick.test",
        origin: "https://admin.avenick.test",
        "sec-fetch-site": "same-origin",
      },
    });

    expect((await mw(request))!.status).toBe(200);
  });

  it("does not apply the browser-origin gate to safe reads", async () => {
    const mw = createMiddleware("admin", as(UserRole.ADMIN));
    const request = new NextRequest("https://admin.avenick.test/api/admin/users", {
      headers: { origin: "https://attacker.example", "sec-fetch-site": "cross-site" },
    });

    expect((await mw(request))!.status).toBe(200);
  });
});

describe("public catalog API contract", () => {
  it("serves /api/brands to anonymous visitors", async () => {
    // /brands is a public page that renders from this endpoint. If the API is
    // not public, an anonymous visitor gets a 401 behind a public route.
    const mw = createMiddleware("customer", anon);
    const res = await mw(req("/api/brands"));

    expect(res!.status).toBe(200);
    expect(res!.headers.get("location")).toBeNull();
  });

  it("keeps the other public catalog endpoints anonymous", async () => {
    const mw = createMiddleware("customer", anon);
    for (const path of ["/api/products", "/api/categories"]) {
      const res = await mw(req(path));
      expect(res!.status, `${path} should be public`).toBe(200);
    }
  });

  it("does not make the whole customer API public", async () => {
    const mw = createMiddleware("customer", anon);
    const res = await mw(req("/api/orders"));

    expect(res!.status).toBe(401);
  });

  it("does not expose brands on the seller or admin portals", async () => {
    for (const portal of ["seller", "admin"] as const) {
      const mw = createMiddleware(portal, anon);
      const res = await mw(req("/api/brands"));
      expect(res!.status, `${portal} must not treat /api/brands as public`).toBe(401);
    }
  });
});

describe("return path preservation through login", () => {
  it("preserves the query string in callbackUrl", async () => {
    // A bare pathname drops filters, variant selection and RFQ context, so the
    // visitor returns to a different page than the one they were sent from.
    const mw = createMiddleware("customer", anon);
    const res = await mw(req("/b2b/rfq/new?productId=p-1&supplier=s-9"));

    const location = new URL(res!.headers.get("location")!);
    expect(location.searchParams.get("callbackUrl")).toBe(
      "/b2b/rfq/new?productId=p-1&supplier=s-9",
    );
  });

  it("still sets a callbackUrl when there is no query string", async () => {
    const mw = createMiddleware("customer", anon);
    const res = await mw(req("/account/orders"));

    const location = new URL(res!.headers.get("location")!);
    expect(location.searchParams.get("callbackUrl")).toBe("/account/orders");
  });
});

describe("static-asset skip does not become an auth bypass", () => {
  it("still authenticates an API path that merely contains a dot", async () => {
    // `pathname.includes(".")` skipped middleware for any dotted path, so a
    // protected API route could be reached unauthenticated just by naming it
    // with a dot.
    const mw = createMiddleware("customer", anon);
    for (const path of [
      "/api/orders/abc.def",
      "/api/b2b/purchase-orders/x.y",
      "/api/orders/report.json",
      "/api/orders/archive.png",
    ]) {
      const res = await mw(req(path));
      expect(res!.status, `${path} must still require authentication`).toBe(401);
    }
  });

  it("still authenticates a page path that merely contains a dot", async () => {
    const mw = createMiddleware("admin", anon);
    const res = await mw(req("/users/john.doe"));

    expect(res!.status).toBe(307);
    expect(res!.headers.get("location")).toContain("/login");
  });

  it("lets genuine static assets through", async () => {
    const mw = createMiddleware("customer", anon);
    for (const path of ["/logo.svg", "/fonts/inter.woff2", "/site.webmanifest", "/robots.txt"]) {
      const res = await mw(req(path));
      expect(res!.status, `${path} should pass through`).toBe(200);
      expect(res!.headers.get("location")).toBeNull();
    }
  });

  it("does not treat a dotted directory segment as an asset", async () => {
    // "/assets.v2/orders" ends in a path segment, not an extension.
    const mw = createMiddleware("admin", anon);
    const res = await mw(req("/assets.v2/orders"));

    expect(res!.status).toBe(307);
  });
});

/**
 * A path that names no route is a 404, not a sign-in page.
 *
 * Every unmatched customer URL answered `307 -> /login?callbackUrl=…`: a typo,
 * a dead link from an old email, a crawler's probe. The visitor who had never
 * held an account was greeted with "Welcome back", and not one request ever
 * reached app/not-found.tsx. The app now passes the first segments it can route
 * and the middleware rewrites anything else to a path nothing can be routed to.
 *
 * The value of the change is in what it does NOT move: every real private route
 * still goes to sign in, every API still answers JSON, and the two operator
 * portals, which pass no list, behave exactly as before.
 */
describe("unrouted paths reach the 404 page", () => {
  const KNOWN = ["about", "account", "api", "auth", "b2b", "checkout", "orders", "products"];
  const customer = (auth = anon) =>
    createMiddleware("customer", auth, { knownTopLevelSegments: KNOWN });

  const isRewrittenTo404 = (res: Response) =>
    res.status === 200 &&
    res.headers.get("location") === null &&
    new URL(res.headers.get("x-middleware-rewrite") ?? "http://x/").pathname === "/_unrouted";

  it.each([
    "/this-page-does-not-exist",
    "/definitely-not-a-route",
    "/wp-admin",
    "/accounts",
    "/b2b-internal",
    "/nope/deeper/still",
  ])(
    "rewrites anonymous %s to the unrouted path instead of redirecting to /login",
    async (path) => {
      const res = await customer()(req(path));
      expect(
        isRewrittenTo404(res),
        `${path} answered ${res.status} ${res.headers.get("location") ?? ""}`,
      ).toBe(true);
    },
  );

  it("lets the private unrouted sentinel reach Next instead of rewriting it forever", async () => {
    const res = await customer()(req("/_unrouted"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    expect(res.headers.get("location")).toBeNull();
  });

  it("gives a signed-in buyer the same 404, because who is asking does not change whether a page exists", async () => {
    const res = await customer(as(UserRole.COMPANY_BUYER))(req("/this-page-does-not-exist"));
    expect(isRewrittenTo404(res)).toBe(true);
  });

  it.each([
    "/account",
    "/account/orders",
    "/orders/1",
    "/checkout",
    "/b2b/team",
  ])("still sends anonymous %s to sign in", async (path) => {
    const res = await customer()(req(path));
    expect(res.status, path).toBe(307);
    const location = new URL(res.headers.get("location")!);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("callbackUrl")).toBe(path);
  });

  it("lets an invited owner reach the one-time acceptance page without a session", async () => {
    const res = await customer()(req("/auth/accept-invite?token=signed-token"));
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
  });

  it("still answers a protected API with a JSON 401", async () => {
    const res = await customer()(req("/api/orders"));
    expect(res.status).toBe(401);
  });

  it("leaves the home page, public pages and static assets alone", async () => {
    for (const path of ["/", "/about", "/products/some-slug", "/robots.txt", "/logo.svg"]) {
      const res = await customer()(req(path));
      expect(res.status, path).toBe(200);
      expect(res.headers.get("x-middleware-rewrite"), `${path} must not be rewritten`).toBeNull();
    }
  });

  it("changes nothing on the seller and admin portals, which pass no list", async () => {
    for (const portal of ["seller", "admin"] as const) {
      const res = await createMiddleware(portal, anon)(req("/this-page-does-not-exist"));
      expect(res.status, portal).toBe(307);
      expect(res.headers.get("location"), portal).toContain("/login");
    }
  });
});
