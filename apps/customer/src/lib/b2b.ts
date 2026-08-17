import { cookies } from "next/headers";
import { cookieHeaderFromStore, fetchBackendJsonWithCookies } from "@/lib/backend";
import { getServerB2BContext } from "@/lib/b2b-server";

/** Return shape for B2B form server actions (used with useActionState). */
export type B2BActionState = { error?: string; ok?: boolean; message?: string };

export async function fetchB2BJson<T>(path: string, init?: RequestInit) {
  const cookieStore = cookies();
  return fetchBackendJsonWithCookies<T>(path, init, cookieHeaderFromStore(cookieStore));
}

/**
 * Resolve the signed-in user's B2B context (their company membership).
 * Returns null for users who aren't part of a company.
 */
export async function getB2BContext() {
  return getServerB2BContext();
}
