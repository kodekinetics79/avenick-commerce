/**
 * The invoicing words the seller and admin portals share: the signed documents'
 * forms, and what the services' English reasons are said as (see zatca-text.ts).
 */
import en from "./en.json";
import ar from "./ar.json";

type Sections = Record<string, unknown>;

/** A portal's invoicing namespace: the shared sections, with its own words over them. */
export function withZatcaMessages(own: object | undefined, locale: string): Sections {
  const shared: Sections = locale === "ar" ? ar : en;
  const mine = (own ?? {}) as Sections;
  return Object.fromEntries(
    [...new Set([...Object.keys(shared), ...Object.keys(mine)])].map((section) => [
      section,
      { ...(shared[section] as object | undefined), ...(mine[section] as object | undefined) },
    ]),
  );
}
