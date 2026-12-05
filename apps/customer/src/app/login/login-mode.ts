export type LoginMode = "individual" | "company";

/** Classify only the pathname; query strings and fragments do not change the workspace. */
export function loginModeForReturnTo(returnTo: string): LoginMode {
  const pathname = new URL(returnTo || "/", "https://avenick.local").pathname;
  return pathname === "/b2b" || pathname.startsWith("/b2b/") ? "company" : "individual";
}

/**
 * Keep the original, already-validated destination whenever the visitor returns
 * to the mode in which they arrived. Switching modes uses a safe home route,
 * but switching back restores the exact checkout, RFQ, query and fragment.
 */
export function destinationForLoginMode({
  initialMode,
  selectedMode,
  initialReturnTo,
}: {
  initialMode: LoginMode;
  selectedMode: LoginMode;
  initialReturnTo: string;
}): string {
  if (selectedMode === initialMode) return initialReturnTo;
  return selectedMode === "company" ? "/b2b" : "/account/orders";
}
