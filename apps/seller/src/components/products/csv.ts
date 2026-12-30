import type { ImportRow } from "@/app/products/actions";
import { slugify } from "@avenick/utils";
export { downloadCsv } from "./csv-download";

/**
 * The CSV contract, in one place.
 *
 * The import sheet tells a seller with a bad header to export the table first
 * to get the right shape (`sellerCatalog.import.exportFirst`). That sentence is
 * only true while one list defines both sides, so the export writer and the
 * import reader share this module rather than each carrying their own copy of
 * the column names.
 */
export const PRODUCT_CSV_HEADERS = [
  "sku",
  "nameEn",
  "nameAr",
  "descriptionEn",
  "descriptionAr",
  "categorySlug",
  "brandSlug",
  "origin",
  "isB2CEnabled",
  "isB2BEnabled",
  "moq",
  "status",
  "price",
  "currency",
  "stock",
  "imageUrl",
] as const;

const IMPORT_STATUSES = [
  "DRAFT",
  "PENDING_REVIEW",
  "SUBMIT_FOR_REVIEW",
  "ACTIVE",
  "INACTIVE",
  "SUPPRESSED",
  "SUSPENDED",
  "REJECTED",
] as const;

/** The minimum a row needs to be exportable; ProductRow satisfies it structurally. */
export interface ProductCsvSource {
  sku: string;
  nameEn: string;
  nameAr: string;
  descriptionEn: string | null;
  descriptionAr: string | null;
  categorySlug: string;
  categoryLabel: string;
  brandSlug: string | null;
  brandLabel: string | null;
  origin: string | null;
  isB2CEnabled: boolean;
  isB2BEnabled: boolean;
  moq: number;
  status: string;
  price: number | null;
  currency: string | null;
  csvPrice: number | null;
  csvCurrency: string | null;
  available: number;
  /** Absolute on-hand quantity, null when multiple stock identities cannot fit one cell. */
  onHand: number | null;
  stockRecorded: boolean;
  imageUrl: string | null;
}

/**
 * Spreadsheet applications execute cells beginning with these characters even
 * when the CSV quotes them. Prefixing an apostrophe keeps the exported value
 * inert while displaying the seller's original text.
 */
/**
 * Cells a spreadsheet could read as a formula. Text that already starts with
 * apostrophes before one is matched too, so the guard can always be removed
 * without eating an apostrophe the seller typed.
 */
const FORMULA_LIKE = /^'*(?:[\t\r]|\s*[=+\-@])/;

export function spreadsheetSafeCell(value: unknown): string {
  const text = String(value ?? "");
  return FORMULA_LIKE.test(text) ? `'${text}` : text;
}

/** The inverse of spreadsheetSafeCell, for reading an exported file back. */
function unguardedCell(text: string): string {
  return text.startsWith("'") && FORMULA_LIKE.test(text.slice(1)) ? text.slice(1) : text;
}

export function csvCell(value: unknown) {
  const text = spreadsheetSafeCell(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function buildProductCsv(rows: readonly ProductCsvSource[]): string {
  const lines = [PRODUCT_CSV_HEADERS.join(",")];
  for (const row of rows) {
    lines.push([
      row.sku,
      row.nameEn,
      row.nameAr,
      row.descriptionEn ?? "",
      row.descriptionAr ?? "",
      row.categorySlug || row.categoryLabel,
      row.brandSlug || row.brandLabel || "",
      row.origin ?? "",
      String(row.isB2CEnabled),
      String(row.isB2BEnabled),
      row.moq,
      row.status,
      row.csvPrice ?? "",
      row.csvPrice == null ? "" : row.csvCurrency,
      row.stockRecorded && row.onHand !== null ? String(row.onHand) : "",
      row.imageUrl ?? "",
    ].map(csvCell).join(","));
  }
  return lines.join("\n");
}

/** A downloadable create-ready example. Review-ready rows require an image URL. */
export function buildProductCsvTemplate(): string {
  // The image must be uploaded through the seller image control first. This
  // example follows that object key shape and is not a hotlink.
  const example = [
    "DEMO-100",
    "Industrial pressure transmitter",
    "ناقل ضغط صناعي",
    "Source-backed product description",
    "وصف المنتج",
    "instrumentation-and-sensors",
    "wika",
    "SA",
    "false",
    "true",
    "1",
    "SUBMIT_FOR_REVIEW",
    "99.50",
    "SAR",
    "10",
    "https://storage.example.test/public/sellers/example-seller/products/example-0123456789ab.webp",
  ] as const;
  return [PRODUCT_CSV_HEADERS.join(","), example.map(csvCell).join(",")].join("\n");
}

/** Minimal RFC-4180-ish CSV parser: handles quoted fields, escaped quotes, CRLF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let field = "";
  let row: string[] = [];
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); rows.push(row); field = ""; row = []; }
    else if (c === "\r") { /* skip */ }
    else field += c;
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/**
 * Why a file could not be turned into rows, as a code rather than a sentence.
 * This module has no translator in scope, so the refusal is NAMED here and
 * WORDED by the sheet that renders it (`sellerCatalog.import.problem.*`).
 */
export type ImportRowsProblem =
  | { code: "NO_DATA_ROWS" }
  /** Carries the header the file was expected to have, for the sentence. */
  | { code: "NO_SKU_COLUMN"; expectedHeader: string }
  | { code: "INVALID_ROW"; row: number; field: string; detail: string };

/**
 * Turn a parsed grid into the rows the server action accepts, or say why it
 * cannot. The refusals are the file's problem, not the seller's: they name the
 * missing thing rather than reporting a generic failure.
 */
export function toImportRows(grid: string[][]): { rows: ImportRow[] } | { error: ImportRowsProblem } {
  if (grid.length < 2) {
    return { error: { code: "NO_DATA_ROWS" } };
  }
  const header = grid[0].map((cell) => cell.trim().toLowerCase());
  const indexOf = (name: string) => header.indexOf(name.toLowerCase());
  const skuIndex = indexOf("sku");
  if (skuIndex === -1) {
    return { error: { code: "NO_SKU_COLUMN", expectedHeader: PRODUCT_CSV_HEADERS.join(", ") } };
  }
  const cols = {
    nameEn: indexOf("nameen"),
    nameAr: indexOf("namear"),
    descriptionEn: indexOf("descriptionen"),
    descriptionAr: indexOf("descriptionar"),
    categorySlug: indexOf("categoryslug"),
    brandSlug: indexOf("brandslug"),
    origin: indexOf("origin"),
    isB2CEnabled: indexOf("isb2cenabled"),
    isB2BEnabled: indexOf("isb2benabled"),
    moq: indexOf("moq"),
    status: indexOf("status"),
    price: indexOf("price"),
    currency: indexOf("currency"),
    stock: indexOf("stock"),
    imageUrl: indexOf("imageurl"),
  };
  const cell = (row: string[], index: number) => {
    const value = index >= 0 ? row[index] : undefined;
    return value === undefined ? undefined : unguardedCell(value);
  };

  const rows: ImportRow[] = [];
  for (let index = 1; index < grid.length; index++) {
    const row = grid[index]!;
    const invalid = (field: string, detail: string): { error: ImportRowsProblem } => ({
      error: { code: "INVALID_ROW", row: index + 1, field, detail },
    });
    const isB2CEnabled = cell(row, cols.isB2CEnabled)?.trim().toLowerCase();
    const isB2BEnabled = cell(row, cols.isB2BEnabled)?.trim().toLowerCase();
    const moq = cell(row, cols.moq)?.trim();
    const categorySlug = cell(row, cols.categorySlug)?.trim();
    const brandSlug = cell(row, cols.brandSlug)?.trim();
    const status = cell(row, cols.status)?.trim().toUpperCase();
    const currency = cell(row, cols.currency)?.trim().toUpperCase();
    for (const [field, value] of [["isB2CEnabled", isB2CEnabled], ["isB2BEnabled", isB2BEnabled]] as const) {
      if (value && value !== "true" && value !== "false") return invalid(field, "must be true or false");
    }
    if (moq && (!/^\d+$/.test(moq) || Number(moq) < 1)) return invalid("moq", "must be a whole number of 1 or more");
    if (status && !(IMPORT_STATUSES as readonly string[]).includes(status)) {
      return invalid("status", `must be one of ${IMPORT_STATUSES.join(", ")}`);
    }
    if (currency && !/^[A-Z]{3}$/.test(currency)) return invalid("currency", "must be a three-letter currency code");
    rows.push({
      sku: cell(row, skuIndex) ?? "",
      nameEn: cell(row, cols.nameEn),
      nameAr: cell(row, cols.nameAr),
      descriptionEn: cell(row, cols.descriptionEn),
      descriptionAr: cell(row, cols.descriptionAr),
      categorySlug: categorySlug?.includes(" ") || categorySlug?.includes("&")
        ? slugify(categorySlug.replace(/&/g, " and "))
        : categorySlug,
      brandSlug: brandSlug && (/[A-Z]/.test(brandSlug) || brandSlug.includes(" ") || brandSlug.includes("&"))
        ? slugify(brandSlug.normalize("NFKD").replace(/&/g, " and "))
        : brandSlug,
      origin: cell(row, cols.origin)?.trim().toUpperCase(),
      isB2CEnabled,
      isB2BEnabled,
      moq,
      status,
      price: cell(row, cols.price),
      currency,
      stock: cell(row, cols.stock),
      imageUrl: cell(row, cols.imageUrl),
    });
  }
  return { rows };
}

/**
 * Split "SKU \"ABC\": reason" into its two halves so the report can set the SKU
 * in the mono face beside the sentence. A message that does not carry a SKU is
 * returned whole rather than mangled.
 */
export function splitImportIssue(message: string): { sku: string | null; detail: string } {
  const match = /^SKU "(.*?)"(?::\s*)?(.*)$/.exec(message);
  if (!match) return { sku: null, detail: message };
  const detail = match[2].trim();
  return { sku: match[1], detail: detail === "" ? message : detail };
}
