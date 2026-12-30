/**
 * The tax document before it becomes XML: what it holds, what it totals and what
 * makes it unissuable. Missing data fails closed; nothing is filled in here.
 */
import { divideHalfUp, parseScaled, percentOf, type Halalas } from "./money";

export type ZatcaDocumentKind = "388" | "381" | "383";
export type ZatcaProfile = "STANDARD" | "SIMPLIFIED";
export type ZatcaIdScheme = "CRN" | "MOM" | "MLS" | "SAG" | "OTH" | "700" | "NAT" | "TIN" | "IQA" | "PAS" | "GCC";
export type ZatcaAddress = {
  street: string;
  additionalStreet?: string;
  buildingNumber: string;
  plotIdentification?: string;
  district: string;
  city: string;
  postalZone: string;
  region?: string;
  countryCode: string;
};
export type ZatcaParty = {
  name: string;
  vatNumber?: string;
  id?: { scheme: ZatcaIdScheme; value: string };
  address?: ZatcaAddress;
};
/** unitPrice and discount are net of VAT; discount is for the whole line. */
export type ZatcaLine = { name: string; quantity: number; unitPrice: Halalas; discount: Halalas; vatRate: 15 };
export type ZatcaDocumentModel = {
  kind: ZatcaDocumentKind;
  profile: ZatcaProfile;
  number: string;
  uuid: string;
  /** Asia/Riyadh, yyyy-MM-dd and HH:mm:ss. */
  issueDate: string;
  issueTime: string;
  icv: number;
  previousHash: string;
  seller: ZatcaParty & { vatNumber: string; id: { scheme: ZatcaIdScheme; value: string }; address: ZatcaAddress };
  buyer?: ZatcaParty;
  thirdParty?: boolean;
  supplyDate?: string;
  paymentMeansCode: "10" | "30" | "42" | "48" | "1";
  note?: string;
  orderReference?: string;
  /** The invoice being corrected. Required on 381 and 383. */
  reference?: { number: string; issueDate: string; reason: string };
  lines: ZatcaLine[];
  /** What the buyer was actually charged, VAT included. */
  chargedTotal?: Halalas;
};
export type ZatcaTotals = {
  /** The lines before any discount: quantity times unit price, summed. */
  lineExtension: Halalas;
  /** Every discount together, stated once on the document. */
  allowance: Halalas;
  taxExclusive: Halalas;
  tax: Halalas;
  taxInclusive: Halalas;
  rounding: Halalas;
  payable: Halalas;
  /**
   * Each line after its discount, as a printed invoice shows it; discount is the
   * line's own plus any share of a charge below the listed total.
   */
  lines: { net: Halalas; discount: Halalas; tax: Halalas; gross: Halalas }[];
};

/** Previous-invoice hash of a unit's first document (ZATCA's fixed initial value). */
export const FIRST_PREVIOUS_HASH =
  "NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==";

export const VAT_RATE = 15;
/** Quantities carry six decimals. */
const QUANTITY_SCALE = 1_000_000n;
/** ZATCA limits an amount field to 14 characters: 99999999999.99. */
const MAX_AMOUNT = 9_999_999_999_999;
/** With a longer seller name the QR passes its 1000-character limit. */
const MAX_SELLER_NAME_BYTES = 360;

const scaledQuantity = (quantity: number): bigint => parseScaled(quantity, 6);

const withVat = (net: Halalas): Halalas => net + percentOf(net, VAT_RATE);

/** Each line's net as listed: quantity times unit price, less the line's own discount. */
function listedNets(lines: ZatcaLine[]): Halalas[] {
  return lines.map((line) => {
    const beforeDiscount = divideHalfUp(scaledQuantity(line.quantity) * BigInt(line.unitPrice), QUANTITY_SCALE);
    return Number(beforeDiscount) - line.discount;
  });
}

/** The largest net whose total with VAT does not exceed what was charged. */
function largestNetWithin(charged: Halalas): Halalas {
  let net = Number((BigInt(charged) * 100n) / BigInt(100 + VAT_RATE));
  while (withVat(net + 1) <= charged) net += 1;
  while (withVat(net) > charged) net -= 1;
  return net;
}

/** Takes the amount off the largest line, then the next, never taking one below zero. */
function takeFromLargest(nets: Halalas[], amount: Halalas): Halalas[] {
  const reduced = [...nets];
  let left = amount;
  for (const index of [...nets.keys()].sort((a, b) => nets[b]! - nets[a]!)) {
    const taken = Math.min(left, reduced[index]!);
    reduced[index]! -= taken;
    left -= taken;
  }
  return reduced;
}

const sum = (amounts: Halalas[]): Halalas => amounts.reduce((total, amount) => total + amount, 0);

export function computeTotals(model: Pick<ZatcaDocumentModel, "lines" | "chargedTotal">): ZatcaTotals {
  const listedByLine = listedNets(model.lines);
  const listed = sum(listedByLine);
  let nets = listedByLine;
  const charged = model.chargedTotal;
  // Charged less than listed: the document must state what was paid, so the
  // difference is one more discount, before VAT, and as small as it can be.
  if (charged !== undefined && charged < withVat(listed)) {
    nets = takeFromLargest(nets, listed - largestNetWithin(charged));
  }
  const lines = nets.map((net, index) => {
    const line = model.lines[index]!;
    const tax = percentOf(net, line.vatRate);
    const discount = line.discount + listedByLine[index]! - net;
    return { net, discount, tax, gross: net + tax };
  });
  // Discounts are one document allowance; there are no charges, fees are lines.
  const allowance = sum(lines.map((line) => line.discount));
  const taxExclusive = sum(nets);
  const lineExtension = taxExclusive + allowance;
  // VAT on the category total, not the sum of the line VAT.
  const tax = percentOf(taxExclusive, VAT_RATE);
  const taxInclusive = taxExclusive + tax;
  // Never negative (BR-KSA-F-04): a lower charge was taken off the lines above.
  const payable = charged ?? taxInclusive;
  const rounding = payable - taxInclusive;
  return { lineExtension, allowance, taxExclusive, tax, taxInclusive, rounding, payable, lines };
}

/** Saudi local time: UTC+3, no daylight saving. */
export function riyadhDateTime(at: Date): { date: string; time: string } {
  const local = new Date(at.getTime() + 3 * 3_600_000).toISOString();
  return { date: local.slice(0, 10), time: local.slice(11, 19) };
}

const VAT_NUMBER = /^3\d{13}3$/;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** A SHA-256 in base64, 44 characters. */
const HASH = /^[A-Za-z0-9+/]{43}=$/;
/** Anything XML 1.0 cannot carry, lone surrogates included. */
const NOT_XML = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;
const SELLER_SCHEMES: ZatcaIdScheme[] = ["CRN", "MOM", "MLS", "SAG", "OTH", "700"];
const BUYER_SCHEMES: ZatcaIdScheme[] = ["NAT", "TIN", "IQA", "PAS", "CRN", "MOM", "MLS", "SAG", "GCC", "OTH"];
const ID_FORMAT: Partial<Record<ZatcaIdScheme, [RegExp, string]>> = {
  CRN: [/^\d{10}$/, "A commercial registration number is 10 digits"],
  "700": [/^7\d{9}$/, "A 700 number is 10 digits starting with 7"],
  NAT: [/^1\d{9}$/, "A national ID is 10 digits starting with 1"],
  IQA: [/^2\d{9}$/, "An Iqama number is 10 digits starting with 2"],
  TIN: [/^3\d{9}$/, "A TIN is 10 digits starting with 3"],
};

type Issue = { field: string; message: string };
type Report = (field: string, message: string) => void;

function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

function checkText(report: Report, field: string, value: string | undefined, max: number, min = 1): void {
  const length = value?.trim().length ?? 0;
  if (length === 0) report(field, "Required");
  else if (length < min || value!.length > max) report(field, `Must be ${min} to ${max} characters`);
}

function checkCharacters(report: Report, value: unknown, path: string): void {
  if (typeof value === "string") {
    if (NOT_XML.test(value)) report(path, "Contains a character XML cannot carry");
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) checkCharacters(report, child, path ? `${path}.${key}` : key);
  }
}

function checkId(report: Report, field: string, id: NonNullable<ZatcaParty["id"]>, schemes: ZatcaIdScheme[]): void {
  if (!schemes.includes(id.scheme)) report(`${field}.scheme`, `Scheme must be one of ${schemes.join(", ")}`);
  const value = id.value ?? "";
  const format = ID_FORMAT[id.scheme];
  if (!/^[A-Za-z0-9]{1,15}$/.test(value)) report(`${field}.value`, "Letters and digits only, up to 15");
  else if (format && !format[0].test(value)) report(`${field}.value`, format[1]);
}

function checkAddress(report: Report, field: string, address: ZatcaAddress): void {
  checkText(report, `${field}.street`, address.street, 127);
  checkText(report, `${field}.district`, address.district, 127);
  checkText(report, `${field}.city`, address.city, 127);
  if (address.additionalStreet !== undefined) {
    checkText(report, `${field}.additionalStreet`, address.additionalStreet, 127);
  }
  if (address.region !== undefined) checkText(report, `${field}.region`, address.region, 127);
  if (!/^\d{4}$/.test(address.buildingNumber ?? "")) report(`${field}.buildingNumber`, "Must be 4 digits");
  if (address.plotIdentification !== undefined && !/^\d{4}$/.test(address.plotIdentification)) {
    report(`${field}.plotIdentification`, "Must be 4 digits");
  }
  if (!/^\d{5}$/.test(address.postalZone ?? "")) report(`${field}.postalZone`, "Must be 5 digits");
  // Exports are not supported, so both parties are in the Kingdom.
  if (address.countryCode !== "SA") report(`${field}.countryCode`, "Must be SA");
}

function checkSeller(report: Report, seller: ZatcaDocumentModel["seller"]): void {
  if (!seller.name?.trim()) report("seller.name", "Required");
  else if (Buffer.byteLength(seller.name, "utf8") > MAX_SELLER_NAME_BYTES) {
    report("seller.name", `Must be at most ${MAX_SELLER_NAME_BYTES} bytes in UTF-8`);
  }
  if (!VAT_NUMBER.test(seller.vatNumber ?? "")) report("seller.vatNumber", "Must be 15 digits, starting and ending with 3");
  if (seller.id) checkId(report, "seller.id", seller.id, SELLER_SCHEMES);
  else report("seller.id", "Required");
  if (!seller.address) return report("seller.address", "Required");
  checkAddress(report, "seller.address", seller.address);
  if (seller.address.plotIdentification === undefined) report("seller.address.plotIdentification", "Required");
}

function checkBuyer(report: Report, buyer: ZatcaParty | undefined, standard: boolean): void {
  if (standard) {
    checkText(report, "buyer.name", buyer?.name, 127);
    if (!buyer?.vatNumber && !buyer?.id) report("buyer.id", "A VAT number or another buyer ID is required");
    if (!buyer?.address) report("buyer.address", "Required");
    else {
      if (buyer.address.plotIdentification === undefined) report("buyer.address.plotIdentification", "Required");
      if (buyer.address.region === undefined) report("buyer.address.region", "Required");
    }
  } else if (buyer?.name) {
    checkText(report, "buyer.name", buyer.name, 127);
  }
  if (buyer?.vatNumber && !VAT_NUMBER.test(buyer.vatNumber)) {
    report("buyer.vatNumber", "Must be 15 digits, starting and ending with 3");
  }
  if (buyer?.id) checkId(report, "buyer.id", buyer.id, BUYER_SCHEMES);
  if (buyer?.address) checkAddress(report, "buyer.address", buyer.address);
}

/** Returns false when any amount is unusable, so that no total can be computed. */
function checkLines(report: Report, lines: ZatcaLine[]): boolean {
  if (!lines?.length) {
    report("lines", "At least one line is required");
    return false;
  }
  let usable = true;
  let total = 0n;
  lines.forEach((line, index) => {
    const field = `lines.${index}`;
    const fail = (name: string, message: string) => {
      report(`${field}.${name}`, message);
      usable = false;
    };
    checkText(report, `${field}.name`, line.name, 1000, 3);
    if (line.vatRate !== VAT_RATE) fail("vatRate", "Only the standard rate of 15% is supported");
    const quantityOk = line.quantity > 0 && line.quantity < 1e9 && Number(line.quantity.toFixed(6)) === line.quantity;
    if (!quantityOk) fail("quantity", "Must be above zero, below a billion, with at most 6 decimals");
    for (const name of ["unitPrice", "discount"] as const) {
      const amount = line[name];
      if (!Number.isSafeInteger(amount) || amount < 0 || amount > MAX_AMOUNT) {
        fail(name, "Must be a whole, non-negative number of halalas");
      }
    }
    if (!usable) return;
    const gross = scaledQuantity(line.quantity) * BigInt(line.unitPrice);
    if (BigInt(line.discount) * QUANTITY_SCALE > gross) fail("discount", "Cannot exceed quantity times unit price");
    total += gross / QUANTITY_SCALE;
  });
  // With VAT on top, the total must still fit the amount field.
  if (usable && total + divideHalfUp(total * BigInt(VAT_RATE), 100n) > BigInt(MAX_AMOUNT)) {
    report("lines", "The total is too large");
    return false;
  }
  return usable;
}

/** Every reason this document cannot be issued. Empty means valid. */
export function validateModel(model: ZatcaDocumentModel): Issue[] {
  const issues: Issue[] = [];
  const report: Report = (field, message) => issues.push({ field, message });
  const standard = model.profile === "STANDARD";
  const note = model.kind === "381" || model.kind === "383";

  checkCharacters(report, model, "");
  if (!["388", "381", "383"].includes(model.kind)) report("kind", "Must be 388, 381 or 383");
  if (!standard && model.profile !== "SIMPLIFIED") report("profile", "Must be STANDARD or SIMPLIFIED");
  if (!["10", "30", "42", "48", "1"].includes(model.paymentMeansCode)) {
    report("paymentMeansCode", "Must be 10, 30, 42, 48 or 1");
  }
  checkText(report, "number", model.number, 127);
  if (!UUID_V4.test(model.uuid ?? "")) report("uuid", "Must be a version 4 UUID");
  if (!isDate(model.issueDate)) report("issueDate", "Must be a date, yyyy-MM-dd");
  else if (model.issueDate > riyadhDateTime(new Date()).date) report("issueDate", "Cannot be in the future");
  if (!/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(model.issueTime ?? "")) report("issueTime", "Must be HH:mm:ss");
  if (!Number.isSafeInteger(model.icv) || model.icv < 1) report("icv", "Must be a whole number from 1");
  if (model.previousHash !== FIRST_PREVIOUS_HASH && !HASH.test(model.previousHash ?? "")) {
    report("previousHash", "Must be the first previous hash or a 44-character base64 hash");
  }

  if (model.seller) checkSeller(report, model.seller);
  else report("seller", "Required");
  checkBuyer(report, model.buyer, standard);

  if (model.supplyDate !== undefined && !isDate(model.supplyDate)) report("supplyDate", "Must be a date, yyyy-MM-dd");
  if (standard && model.kind === "388" && !model.supplyDate) report("supplyDate", "Required on a tax invoice");
  if (model.note !== undefined) checkText(report, "note", model.note, 1000);
  if (model.orderReference !== undefined) checkText(report, "orderReference", model.orderReference, 127);

  if (note && !model.reference) report("reference", "A credit or debit note must name the original invoice");
  if (note && model.reference) {
    // 127 covers the whole billing reference: number plus the 10-character date.
    checkText(report, "reference.number", model.reference.number, 117);
    if (!isDate(model.reference.issueDate)) report("reference.issueDate", "Must be a date, yyyy-MM-dd");
    else if (model.reference.issueDate > model.issueDate) {
      report("reference.issueDate", "Cannot be after the issue date of the note");
    }
    checkText(report, "reference.reason", model.reference.reason, 127);
  }

  const usable = checkLines(report, model.lines);
  if (model.chargedTotal !== undefined) {
    if (!Number.isSafeInteger(model.chargedTotal) || model.chargedTotal < 0) {
      report("chargedTotal", "Must be a whole, non-negative number of halalas");
    } else if (usable) {
      // Only rounding may separate the two: a halala a line, plus one.
      if (Math.abs(model.chargedTotal - withVat(sum(listedNets(model.lines)))) > model.lines.length + 1) {
        report("chargedTotal", "Differs from the invoice total by more than rounding");
      }
    }
  }
  return issues;
}
