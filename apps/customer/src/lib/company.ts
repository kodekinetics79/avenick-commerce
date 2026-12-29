/**
 * The operating company's own identity is deployment configuration. Source code
 * carries no fallback address, office list, or legal entity: an invented
 * corporate fact is worse than an omitted one because every page renders it as
 * authoritative.
 *
 * When a value is absent or malformed, callers render an explicit configuration
 * state instead of a guessed one.
 */
export interface CompanyAddress {
  line1: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
}

export interface Office {
  city: string;
  country: string;
}

export interface TradingEntity {
  legalName: string;
  line1: string;
  city: string;
  country: string;
}

export interface CompanyRegistration {
  crNumber: string | null;
  vatNumber: string | null;
}

/**
 * Commercial registration and VAT numbers, printed only when configured. Each
 * variable is named in full so Next can inline it into client bundles.
 */
export function companyRegistration(): CompanyRegistration {
  return {
    crNumber: process.env.NEXT_PUBLIC_COMPANY_CR_NUMBER?.trim() || null,
    vatNumber: process.env.NEXT_PUBLIC_COMPANY_VAT_NUMBER?.trim() || null,
  };
}

/** Format: "line1|city|region|postal|country". */
export function companyHeadquarters(): CompanyAddress | null {
  const parts = process.env.NEXT_PUBLIC_COMPANY_HQ_ADDRESS?.trim().split("|").map((part) => part.trim());
  if (!parts || parts.length !== 5 || parts.some((part) => !part)) return null;
  const [line1, city, region, postalCode, country] = parts as [string, string, string, string, string];
  return { line1, city, region, postalCode, country };
}

/** One line, for a footer, contact page, or email signature. */
export function formatAddress(address: CompanyAddress): string {
  return `${address.line1}, ${address.city} ${address.region} ${address.postalCode}, ${address.country}`;
}

/**
 * Format: "City,Country;City,Country". Each office may carry an Arabic
 * counterpart as "English City,English Country|Arabic City|Arabic Country";
 * malformed entries are skipped rather than partially trusted.
 */
export interface LocalizedOffice extends Office {
  cityAr: string | null;
  countryAr: string | null;
}

export function gccOffices(): LocalizedOffice[] {
  const raw = process.env.NEXT_PUBLIC_GCC_OFFICES?.trim();
  if (!raw) return [];
  return raw.split(";").flatMap((entry) => {
    const [identity, cityAr, countryAr] = entry.split("|").map((part) => part.trim());
    const pair = identity?.split(",").map((part) => part.trim()) ?? [];
    if (pair.length !== 2 || pair.some((part) => !part)) return [];
    return [{
      city: pair[0]!,
      country: pair[1]!,
      cityAr: cityAr || null,
      countryAr: countryAr || null,
    }];
  });
}

/** Format: "Legal Name|line1|city|country". */
export function gccTradingEntity(): TradingEntity | null {
  const parts = process.env.NEXT_PUBLIC_GCC_ENTITY?.trim().split("|").map((part) => part.trim());
  if (!parts || parts.length !== 4 || parts.some((part) => !part)) return null;
  const [legalName, line1, city, country] = parts as [string, string, string, string];
  return { legalName, line1, city, country };
}
