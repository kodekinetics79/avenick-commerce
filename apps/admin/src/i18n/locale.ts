export type AdminLocale = "en" | "ar";

/** Only locales with checked-in message bundles may reach the dynamic import. */
export function resolveAdminLocale(value: string | undefined): AdminLocale {
  return value === "ar" ? "ar" : "en";
}
