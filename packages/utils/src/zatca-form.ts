/** Reads the invoicing forms of the seller and admin portals. Server side. */
import { createHash } from "node:crypto";

export const BUYER_ID_SCHEMES = ["CRN", "MOM", "MLS", "SAG", "OTH", "700", "NAT", "TIN", "IQA", "PAS", "GCC"] as const;

const BUYER_FIELDS = [
  "name", "vatNumber", "idScheme", "idValue", "street", "additionalStreet", "buildingNumber",
  "plotIdentification", "district", "city", "postalZone", "region", "countryCode",
] as const;
const ADDRESS_FIELDS = [
  "street", "additionalStreet", "buildingNumber", "plotIdentification", "district", "city", "postalZone", "region",
] as const;

export type BuyerPatch = {
  name: string;
  vatNumber: string;
  id: { scheme: (typeof BUYER_ID_SCHEMES)[number]; value: string } | undefined;
  address: (Record<(typeof ADDRESS_FIELDS)[number], string> & { countryCode: string }) | undefined;
};

const field = (formData: FormData, name: string): string => {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim() : "";
};

/** The text columns the tax profile form edits. The logo is left out: the repository has no upload path for it. */
const PROFILE_TEXT = [
  "vatNumber", "idScheme", "idNumber", "legalNameEn", "legalNameAr", "streetEn", "streetAr", "buildingNumber",
  "plotIdentification", "additionalStreet", "districtEn", "districtAr", "cityEn", "cityAr", "postalZone", "region",
  "countryCode", "businessCategory", "branchName", "paymentTerms", "bankDetails", "footerNote",
] as const;
const VAT_STATUSES = ["UNKNOWN", "REGISTERED", "NOT_REGISTERED"] as const;
const RESIDENCIES = ["UNKNOWN", "KSA", "NON_RESIDENT"] as const;

export type TaxProfileFields = Record<(typeof PROFILE_TEXT)[number], string> & {
  vatStatus: (typeof VAT_STATUSES)[number];
  residency: (typeof RESIDENCIES)[number];
  autoIssueSimplified: boolean;
};

/** A tax profile form's columns and nothing else it may carry. `null` when it is not one the form could send. */
export function taxProfileFields(formData: FormData): TaxProfileFields | null {
  const vatStatus = VAT_STATUSES.find((value) => value === field(formData, "vatStatus"));
  const residency = RESIDENCIES.find((value) => value === field(formData, "residency"));
  const texts = PROFILE_TEXT.map((name) => [name, field(formData, name)] as const);
  if (!vatStatus || !residency || texts.some(([, value]) => value.length > 2000)) return null;
  return {
    ...(Object.fromEntries(texts) as Record<(typeof PROFILE_TEXT)[number], string>),
    vatStatus,
    residency,
    autoIssueSimplified: formData.get("autoIssueSimplified") === "on",
  };
}

/** What the form showed, by input name. */
function shownBuyer(value: string): Record<string, string | undefined> {
  try {
    return (JSON.parse(value || "{}") ?? {}) as Record<string, string | undefined>;
  } catch {
    return {};
  }
}

/**
 * The buyer a draft form asks to save: `undefined` when nothing was touched, so
 * that the account's details are not saved over themselves, and `null` when
 * every field was cleared, which goes back to them.
 */
export function buyerPatch(formData: FormData): BuyerPatch | null | undefined {
  const entered = Object.fromEntries(BUYER_FIELDS.map((name) => [name, field(formData, `buyer.${name}`)])) as Record<
    (typeof BUYER_FIELDS)[number],
    string
  >;
  const shown = shownBuyer(field(formData, "buyerBefore"));
  if (BUYER_FIELDS.every((name) => entered[name] === (shown[`buyer.${name}`] ?? ""))) return undefined;
  if (BUYER_FIELDS.every((name) => name === "idScheme" || name === "countryCode" || !entered[name])) return null;
  const { name, vatNumber, idScheme, idValue } = entered;
  return {
    name,
    vatNumber,
    id: idValue ? { scheme: (idScheme || "OTH") as NonNullable<BuyerPatch["id"]>["scheme"], value: idValue } : undefined,
    address: ADDRESS_FIELDS.some((part) => entered[part])
      ? {
          ...(Object.fromEntries(ADDRESS_FIELDS.map((part) => [part, entered[part]])) as Record<(typeof ADDRESS_FIELDS)[number], string>),
          countryCode: entered.countryCode,
        }
      : undefined,
  };
}

/** A date field's day, as noon in Riyadh so that no zone moves it. Empty is none; `undefined` is not a date. */
export function supplyDay(value: string): Date | null | undefined {
  if (!value) return null;
  const date = new Date(`${value}T12:00:00+03:00`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.getTime()) || !date.toISOString().startsWith(value)) return undefined;
  return date;
}

/**
 * The same form sent twice makes one note: `seen` is how many documents the page
 * showed, and moves on once it shows the note.
 */
export function creditSourceId(seen: string, amount: string | undefined, reason: string): string {
  const count = seen.match(/^\d{1,4}$/)?.[0] ?? "0";
  const digest = createHash("sha256").update(JSON.stringify([amount ?? "", reason])).digest("hex").slice(0, 16);
  return `ui-${count}-${digest}`;
}
