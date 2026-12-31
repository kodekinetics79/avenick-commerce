import { type NextRequest, NextResponse } from "next/server";
import { type Session } from "next-auth";
import type { UserRole } from "@avenick/database";
import { resolveRemotePortalSession, type PortalType } from "./remote-session";

// String literals, not `UserRole.X`. The enum OBJECT is a runtime import from
// @avenick/database, and this module is bundled into edge middleware, where
// pulling that barrel drags in the Prisma client and every request 500s. The
// type import above still checks each literal against the schema's role union,
// so a typo or a renamed role fails the build exactly as it did before.
const PORTAL_ROLE_MAP: Record<PortalType, UserRole[]> = {
  customer: ["CONSUMER", "COMPANY_ADMIN", "COMPANY_BUYER", "COMPANY_APPROVER"],
  seller: ["SELLER_OWNER", "SELLER_STAFF"],
  admin: ["ADMIN", "SUPER_ADMIN"],
};

// Paths that are publicly accessible (no auth required)
const PUBLIC_PATHS: Record<PortalType, string[]> = {
  customer: [
    "/",
    "/products",
    "/search",
    "/login",
    "/register",
    "/auth/forgot-password",
    "/auth/reset-password",
    "/auth/confirm-email",
    "/auth/accept-invite",
    "/deals",
    "/brands",
    "/cart",
    "/wishlist",
    "/categories",
    "/guides",
    "/returns",
    "/support",
    "/privacy",
    "/terms",
    "/cookies",
    "/accessibility",
    "/status",
    // The information and policy surfaces. Every one of these must answer to a
    // visitor with no session: a shopper deciding whether to buy is exactly the
    // person who reads the returns policy, and a warranty page behind a login
    // wall is indistinguishable from not having one. They were 307ing to
    // /login the moment they were added, because any ROUTE absent from this
    // list is private by default — which is the right default, and the reason a
    // new public page has to be named here. (A path that names no route at all
    // is a different question, answered by `knownTopLevelSegments` below: it is
    // a 404, not a sign-in page.)
    "/about",
    "/contact",
    "/shipping",
    "/returns-policy",
    "/warranty",
    // The company-registration door. The page handles a visitor with no session
    // itself — it renders a sign-in prompt and the registration path — so
    // gating it here sent every prospective B2B buyer to a generic login with
    // no explanation, which is the one visitor this door exists to catch.
    "/b2b/register",
    // The colleague's door beside it. Someone whose company is already
    // registered applies to join it here, and by definition has no account
    // yet. /b2b/register links to it and the page handles a visitor with no
    // session itself, so gating it turned that link into a sign-in wall for
    // the one person it was written for. It is a single page with no subtree,
    // which is what makes a prefix entry safe.
    "/b2b/join",
  ],
  seller: ["/login", "/register", "/auth/forgot-password"],
  admin: ["/login"],
};

/**
 * Public at EXACTLY this path — never its subtree.
 *
 * PUBLIC_PATHS is prefix-matched, which is right for `/products` and would be
 * a hole for `/b2b`: one entry there would unlock `/b2b/team`, `/b2b/billing`,
 * `/b2b/purchase-orders` and every other company surface at once.
 *
 * `/b2b` itself is the workspace, and it already handles a visitor it cannot
 * place: the dashboard fetch fails and the page redirects to `/b2b/register`,
 * the door built for a prospect. Gating it in the middleware replaced that with
 * a generic login — and `/b2b` is the header's own "For business" link, so the
 * one visitor the door exists to catch was the one being turned away. Same
 * reasoning as `/b2b/register` above; only the matching differs.
 */
const PUBLIC_EXACT_PATHS: Record<PortalType, string[]> = {
  customer: ["/b2b"],
  seller: [],
  // The scheduler has no session; the route checks CRON_SECRET itself.
  admin: ["/api/cron/zatca"],
};

// API paths that must stay public: catalog browsing and externally-signed
// webhooks (which authenticate via their own signature, not a session).
//
// `/api/brands` belongs here because `/brands` is a public page that renders
// from it. Without this entry an anonymous visitor loads a public route whose
// own data call is rejected with a 401, and the page fails.
const PUBLIC_API_PATHS: Record<PortalType, string[]> = {
  // "/api/signals" is the storefront's view beacon. It is public for the same
  // reason the catalogue is: it is emitted by anonymous browsing, which is the
  // majority of it, and an authenticated-only signal would measure logged-in
  // attention and call it "trending". It carries no personal data and cannot
  // read anything — the route only increments a per-product, per-day counter.
  // "/api/cart" is the basket's "complete your order" lookup. The cart is client
  // state, so most baskets belong to nobody the server can name; an
  // authenticated-only endpoint here would silently return 401 to every
  // anonymous shopper — the exact failure the view beacon shipped with.
  // The "/api/v1/*" entries are the same catalogue, on the surface the mobile
  // app consumes. They have to be listed separately because this allowlist
  // matches on a path prefix, so "/api/products" does not cover
  // "/api/v1/products" — and without them middleware answered 401 before the
  // route handler ran, which meant an anonymous shopper could not see the
  // catalogue at all. That is the entire top of the funnel, and the failure was
  // invisible from the route's own tests: those call the handler directly.
  // "/api/search" is the same public catalogue expressed as typeahead. Keeping
  // it behind a session makes the search field appear interactive while every
  // anonymous query fails before the rate-limited route handler can answer.
  //
  // "/api/v1/checkout/quote" is public for the same reason the cart is — a
  // guest must be able to see what a basket costs before being asked who they
  // are. "/api/v1/auth" is how a native client obtains a session in the first
  // place; requiring one to reach it would be circular. Everything else on the
  // v1 surface — orders, me, addresses, rfqs — stays authenticated.
  customer: [
    "/api/products",
    "/api/categories",
    "/api/brands",
    "/api/search",
    "/api/signals",
    "/api/cart",
    // The floating video ad is shown to visitors who have not signed in.
    "/api/ads",
    "/api/payments/webhook",
    "/api/v1/products",
    "/api/v1/categories",
    "/api/v1/brands",
    "/api/v1/checkout/quote",
    "/api/v1/auth",
    // An invited account has no session until this endpoint writes its first
    // password and activates it. Requiring a session here makes accepting any
    // invitation impossible.
    "/api/auth/invite/redeem",
  ],
  seller: [],
  // The scheduler has no session; the route itself demands CRON_SECRET.
  admin: ["/api/integrations/inbound", "/api/cron/expire-bank-transfers"],
};

/**
 * Extensions actually served as static files from /public.
 *
 * The previous check was `pathname.includes(".")`, which skipped middleware for
 * ANY path containing a dot anywhere — so `/api/orders/abc.def` bypassed
 * authentication entirely. Every route re-authenticates independently, which is
 * why that was not exploitable, but the middleware was not a dependable
 * boundary and the first route to trust it would have been open.
 */
const STATIC_ASSET_EXTENSION =
  /\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|bmp|pdf|css|js|mjs|map|txt|xml|json|webmanifest|woff2?|ttf|otf|eot|mp4|webm)$/i;

function isStaticAsset(pathname: string): boolean {
  // An API route is never a static asset, whatever it is named. `/api/x.json`
  // must still authenticate.
  if (pathname.startsWith("/api/")) return false;
  // The extension must terminate the path, not merely appear within it.
  return STATIC_ASSET_EXTENSION.test(pathname);
}

function isPublicApiPath(pathname: string, portal: PortalType): boolean {
  return PUBLIC_API_PATHS[portal].some((p) => pathname === p || pathname.startsWith(p + "/"));
}

/**
 * Machine ingress that authenticates by signature, not by cookie, so the
 * browser-origin check does not apply. NextAuth routes (OAuth form_post carries
 * the provider's Origin) are skipped earlier with the rest of /api/auth.
 */
const SIGNED_INGRESS_PATHS: Record<PortalType, string[]> = {
  customer: ["/api/payments/webhook"],
  seller: [],
  admin: ["/api/integrations/inbound"],
};

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
export const MAX_MUTATION_BYTES = 1024 * 1024;
export const MAX_ADMIN_CATALOG_IMPORT_BYTES = 8 * 1024 * 1024;

function mutationByteLimit(portal: PortalType, pathname: string): number {
  // This one authenticated route deliberately receives a catalog file in the
  // request body and enforces the same compressed/decompressed bounds again in
  // its Node handler. Keep the exception exact so similarly named paths and the
  // customer/seller portals retain the ordinary 1 MB allocation fence.
  if (portal === "admin" && pathname === "/api/pilot/catalog-import") {
    return MAX_ADMIN_CATALOG_IMPORT_BYTES;
  }
  return MAX_MUTATION_BYTES;
}

function oversizedMutation(request: NextRequest, portal: PortalType, pathname: string): boolean {
  if (SAFE_METHODS.has(request.method.toUpperCase())) return false;
  const declared = Number(request.headers.get("content-length") ?? 0);
  return Number.isFinite(declared) && declared > mutationByteLimit(portal, pathname);
}

/**
 * Reject browser cross-site mutations before a session cookie reaches a route.
 *
 * Origin is compared with the edge-normalised request host rather than the
 * application URL, because Vercel/Render may execute behind an internal origin.
 * Requests without browser provenance headers remain available to trusted
 * server-to-server callers; every route still performs its own authentication.
 */
function isTrustedMutationOrigin(request: NextRequest): boolean {
  if (SAFE_METHODS.has(request.method.toUpperCase())) return true;

  const fetchSite = request.headers.get("sec-fetch-site")?.toLowerCase();
  if (fetchSite === "cross-site") return false;

  const origin = request.headers.get("origin");
  if (!origin) return true;

  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const requestHost = forwardedHost || request.headers.get("host")?.trim() || request.nextUrl.host;
  try {
    return new URL(origin).host === requestHost;
  } catch {
    return false;
  }
}

/**
 * Where a request for a path that names no route is sent.
 *
 * A folder whose name starts with an underscore is a private folder in the App
 * Router and is excluded from routing, so no file anybody adds can ever be
 * served at this path. Rewriting to it is therefore a rewrite to "nothing", and
 * Next answers that the way it answers any unmatched URL: app/not-found.tsx,
 * with a 404 status, and the address bar still showing what the visitor typed.
 */
const UNROUTED_PATH = "/_unrouted";

export interface MiddlewareOptions {
  /**
   * Every first path segment the app can route. When given, a path whose first
   * segment is not listed is answered with the app's 404 page instead of being
   * sent to sign in. See apps/customer/src/lib/route-segments.ts for why the
   * list lives in the app and why the branch fails closed.
   *
   * Omitted by the seller and admin portals, whose behaviour is unchanged: an
   * operator console has no anonymous audience for a 404 page to serve, and
   * every path on it still goes to sign in.
   */
  knownTopLevelSegments?: readonly string[];
}

/**
 * Enforce the public scheme at the application boundary as well as at the
 * hosting edge. The forwarded protocol is authoritative on Vercel/Render;
 * cloning nextUrl preserves the complete path and query string.
 */
export function httpsRedirect(
  request: NextRequest,
  production = process.env.NODE_ENV === "production",
) {
  if (!production) return null;
  // A production build is also how we run the local release candidate. A
  // loopback listener has no public TLS edge and cannot obtain a meaningful
  // certificate, so redirecting it would turn the QA link into an unreachable
  // https://localhost URL. This exception can never match an internet host.
  if (
    request.nextUrl.hostname === "localhost" ||
    request.nextUrl.hostname === "127.0.0.1" ||
    request.nextUrl.hostname === "[::1]"
  ) {
    return null;
  }
  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",", 1)[0]
    ?.trim()
    .toLowerCase();
  if (forwardedProto === "https" || request.nextUrl.protocol === "https:") {
    return null;
  }
  const secure = request.nextUrl.clone();
  secure.protocol = "https:";
  secure.port = "";
  return NextResponse.redirect(secure, 308);
}

function namesNoRoute(pathname: string, knownTopLevelSegments: readonly string[]): boolean {
  if (pathname === "/") return false;
  const firstSegment = pathname.split("/")[1] ?? "";
  return !knownTopLevelSegments.includes(firstSegment);
}

function isPublicPath(pathname: string, portal: PortalType): boolean {
  if (PUBLIC_EXACT_PATHS[portal].includes(pathname)) return true;
  return PUBLIC_PATHS[portal].some(
    (p) =>
      pathname === p ||
      pathname.startsWith(p + "/") ||
      (portal === "customer" && pathname.startsWith("/products/")),
  );
}

/**
 * Build a portal's middleware.
 *
 * `authFn` is optional and the apps deliberately do not pass one. Supplying the
 * NextAuth instance here is what put the Prisma client into the edge bundle:
 * the instance carries the credentials provider, whose authorize() reaches the
 * database, and importing it from middleware.ts dragged that whole graph into a
 * runtime that cannot execute it — the module threw on evaluation and every
 * request to every portal answered 500.
 *
 * Nothing is lost by omitting it. The session strategy is JWT, so `auth()` in
 * middleware only ever decoded the session cookie; resolveRemotePortalSession
 * decodes the same cookie, with the same secret, under the same cookie name,
 * using next-auth/jwt directly — which is edge-safe. The parameter is kept so a
 * split deployment that genuinely needs a different resolver can still pass one.
 */
export function createMiddleware(
  portal: PortalType,
  authFn?: () => Promise<Session | null>,
  options: MiddlewareOptions = {},
) {
  return async function middleware(request: NextRequest) {
    const { pathname } = request.nextUrl;

    // Reject oversized form/API mutations at the edge before parsing allocates
    // attacker-controlled memory. The exact admin pilot-import route has its own
    // bounded 8 MB allowance; ordinary file uploads use presigned storage.
    if (oversizedMutation(request, portal, pathname)) {
      return NextResponse.json(
        { success: false, error: "Payload too large" },
        { status: 413 },
      );
    }

    // Skip Next.js internals, static files, auth endpoints, and health probes
    if (
      pathname.startsWith("/_next") ||
      pathname.startsWith("/api/auth") ||
      pathname === "/api/health" ||
      pathname === "/api/ready" ||
      pathname === "/api/status" ||
      isStaticAsset(pathname)
    ) {
      return NextResponse.next();
    }

    // Unknown customer URLs are rewritten here once so Next can render the
    // app's custom 404 without exposing a private route. Middleware runs again
    // for that internal rewrite; allow the private sentinel through on the
    // second pass or it rewrites to itself until the request times out as 500.
    if (pathname === UNROUTED_PATH) {
      return NextResponse.next();
    }

    // Before the public check and before any session is read: a path that names
    // no route is a 404 for a visitor, a signed-in buyer and a crawler alike, so
    // who is asking does not change the answer. This branch only ever withholds
    // a page — it rewrites to the 404 and never lets a request through — so it
    // cannot open anything the checks below would have closed.
    if (options.knownTopLevelSegments && namesNoRoute(pathname, options.knownTopLevelSegments)) {
      return NextResponse.rewrite(new URL(UNROUTED_PATH, request.url));
    }

    // Before the public check: a public route can still read the session cookie
    // (review posting does), so "public" must not mean "any origin may write".
    const isApi = pathname.startsWith("/api/");
    const isSignedIngress = SIGNED_INGRESS_PATHS[portal].some(
      (p) => pathname === p || pathname.startsWith(p + "/"),
    );
    if (isApi && !isSignedIngress && !isTrustedMutationOrigin(request)) {
      return NextResponse.json(
        { success: false, error: "Invalid request origin" },
        { status: 403 },
      );
    }

    if (isPublicPath(pathname, portal) || isPublicApiPath(pathname, portal)) {
      return NextResponse.next();
    }
    let session: Session | null = null;
    if (authFn) {
      try {
        session = await authFn();
      } catch {
        // A split runtime may not possess the backend JWT signing secret.
      }
    }
    session ??= await resolveRemotePortalSession(portal, request.headers.get("cookie"));

    if (!session?.user) {
      // API clients get a JSON 401 instead of an HTML redirect.
      if (isApi) {
        return NextResponse.json(
          { success: false, error: "Authentication required" },
          { status: 401 },
        );
      }
      const loginUrl = new URL("/login", request.url);
      // Carry the query string too. A bare pathname drops the filters, variant
      // selection and RFQ context the visitor had, so they return to a
      // different page than the one they were sent away from.
      loginUrl.searchParams.set("callbackUrl", `${pathname}${request.nextUrl.search}`);
      return NextResponse.redirect(loginUrl);
    }

    const userRole = (session.user as { role: UserRole }).role;
    const allowedRoles = PORTAL_ROLE_MAP[portal];

    if (!allowedRoles.includes(userRole)) {
      if (isApi) {
        return NextResponse.json(
          { success: false, error: "Insufficient permissions" },
          { status: 403 },
        );
      }
      return NextResponse.redirect(new URL("/login?error=forbidden", request.url));
    }

    return NextResponse.next();
  };
}
