import { createAuth } from "@avenick/auth";
import { resolveRemotePortalSession } from "@avenick/auth/remote-session";
import { headers } from "next/headers";

const instance = createAuth("customer");

export const { handlers, signIn, signOut } = instance;

export async function auth() {
  try {
    const session = await instance.auth();
    if (session) return session;
  } catch {
    // Vercel delegates authentication to Render and may not decode its JWT.
  }
  return resolveRemotePortalSession("customer", (await headers()).get("cookie"));
}

/**
 * Resolve a session with an explicit request cookie rather than the ambient
 * request store. Route handlers already have the cookie in-hand; calling the
 * ambient `headers()` after NextAuth catches an exception can produce a 500
 * outside a component request scope.
 */
export async function authFromCookie(cookieHeader: string | null) {
  return resolveRemotePortalSession("customer", cookieHeader);
}
