/**
 * The invoicing services write their reasons in English. This says them in the
 * reader's language, for the seller and admin portals. A reason it does not know is shown as written, so that
 * nothing is ever hidden or guessed.
 */
export type ZatcaTranslator = (key: string, values?: Record<string, string | number>) => string;

const SERVICE: Record<string, string> = {
  "Invoice not found": "invoiceNotFound",
  "Tax profile not found": "profileNotFound",
  "The tax profile is incomplete": "taxProfileIncomplete",
  "The tax profile changed after it was shown; check it again": "profileChanged",
  "Document not found": "documentNotFound",
  "The invoice has already been issued": "alreadyIssued",
  "A cancelled order is not invoiced": "cancelled",
  "A cancelled order is not invoiced again": "cancelledAgain",
  "The credit note for the previous invoice has not been accepted yet; issue the new invoice after that": "correctionPending",
  "The supplier has no active signing unit": "noUnit",
  "Paid before the signing unit was activated; issue it by hand": "paidBeforeUnit",
  "Accept platform invoicing in the tax settings, or issue this invoice yourself": "acceptInvoice",
  "Accept platform invoicing in the tax settings so this credit note can be issued": "acceptCredit",
  "The invoice could not be issued automatically; issue it by hand to see why": "autoFailed",
  "This draft was written before the current invoicing rules": "legacy",
  "it has been drafted again, so check it and issue it": "redrafted",
  "it could not be drafted again": "notRedrafted",
  "The signing unit belongs to another VAT number": "unitOtherVat",
  "The signing unit belongs to another supplier": "unitOtherSupplier",
  "The document could not be signed; check the signing unit": "signFailed",
  "An administrator's session cannot sign another supplier's invoice; use that supplier's own current user or the platform supplier key": "adminOtherSupplier",
  "An issued invoice cannot be edited; correct it with a credit note": "locked",
  "A reason of up to 127 characters is required": "reason",
  "The supply date is not a date": "supplyDate",
  "The amount is not a number": "amountNumber",
  "The amount must be above zero": "amountZero",
  "The amount is more than is left to credit on this invoice": "amountOver",
  "Only an issued invoice can be credited": "creditUnissued",
  "The invoice has already been credited in full": "creditedFull",
  "A completed refund on this invoice has no credit note yet; make that one first": "refundFirst",
  "Only an issued invoice can be corrected": "correctUnissued",
  "Only SAR orders can be invoiced": "onlySar",
  "The delivery address is not in Saudi Arabia": "notInKingdom",
  "The order predates the saved VAT split, so its delivery VAT is unknown": "noVatSplit",
  "The delivery VAT is not 15% of the delivery fee": "deliveryVat",
  "The order total does not match its lines and delivery": "totalMismatch",
  "Only the standard 15% VAT rate is supported": "vatRate",
  "A product has no Arabic name": "noArabicName",
  "A product's Arabic name must be 3 to 1000 characters": "arabicNameLength",
  "The seller is now supplied by the platform, not under its own name": "platformSupplies",
  "The platform tax profile is incomplete": "platformProfile",
  "The seller's tax profile is incomplete": "profileIncomplete",
  "The seller has no tax profile": "noProfile",
  "The seller's residency is not confirmed": "residencyUnknown",
  "A non-resident seller cannot be invoiced automatically": "nonResident",
  "The seller's VAT registration is not confirmed": "vatUnknown",
  "The seller's VAT status is awaiting admin verification": "awaitingVerification",
  "Only a VAT registered supplier can connect a signing unit": "vatRequired",
  "For a VAT group member, enter the member's 10-digit TIN as the branch name": "groupTin",
  "Complete the tax profile before connecting a unit": "completeProfile",
  "The unit changed while it was being connected; start again": "unitChanged",
  "A new one-time code is needed to connect this unit": "newCode",
  "The one-time code is 6 digits": "codeDigits",
  "Encryption is not configured on the server": "noEncryption",
  "This unit is active; confirm that it should be replaced": "confirmReplace",
  "There is no signing unit to resume": "noResume",
  "The VAT number changed. A new one-time code is needed to connect this unit": "vatChanged",
  "There is no signing unit to disconnect": "noDisconnect",
  "an unexpected error occurred; create it by hand": "creditFailed",
  "the tax authority refused the credentials": "authRefused",
  "the tax authority could not be reached; try again": "authUnreachable",
  "the tax authority did not accept it": "authNotAccepted",
  "the tax authority refused it": "authRefusedIt",
  "the answer could not be read": "authUnread",
  "The certificate issued cannot be used with this unit's key": "certificateMismatch",
  "The authority returned a cleared copy that is not this invoice; a person has to check it and send it again": "clearedCopy",
  "no reason given": "noReason",
  "Unknown error": "unknownError",
};

/** What a compliance run or a certificate request says it was doing. */
const STEPS: Record<string, string> = {
  "The one-time code was not accepted": "stepCode",
  "The production certificate was not issued": "stepProduction",
  "Standard invoice": "stepStandardInvoice",
  "Standard credit note": "stepStandardCredit",
  "Standard debit note": "stepStandardDebit",
  "Simplified invoice": "stepSimplifiedInvoice",
  "Simplified credit note": "stepSimplifiedCredit",
  "Simplified debit note": "stepSimplifiedDebit",
};

type Rest = (text: string) => string;
type Pattern = [RegExp, (match: RegExpMatchArray, t: ZatcaTranslator, rest: Rest) => string];

/** A hold added after another one: "; A credit note ..." says why a note is missing or was voided. */
const ADDED = "(; A credit note .+)?$";
const added = (tail: string | undefined, rest: Rest) => (tail ? `; ${rest(tail.slice(2))}` : "");
/** The authority's words stay as written; only the services' own stand-in for them is translated. */
const reason = (why: string, rest: Rest) => (why === "no reason given" ? rest(why) : why);

const PATTERNS: Pattern[] = [
  [/^A credit note could not be issued(?:: (.+))?$/s, (m, t, rest) =>
    m[1] ? t("service.creditHoldBecause", { why: rest(m[1]) }) : t("service.creditHold")],
  [new RegExp(`^the tax authority rejected credit note (\\S+): (.+?)${ADDED}`, "s"), (m, t, rest) =>
    t("service.noteRejected", { number: m[1]!, why: reason(m[2]!, rest) }) + added(m[3], rest)],
  [/^refund (\S+) could not be matched to an invoice; credit it by hand$/, (m, t) => t("service.refundUnmatched", { id: m[1]! })],
  [/^A credit note made by hand was voided with the rejected invoice: (.+); make it again if it is still owed$/s, (m, t) =>
    t("service.voidedNote", { names: m[1]! })],
  [new RegExp(`^The document is missing details\\. (.+?)${ADDED}`, "s"), (m, t, rest) => {
    const issues = m[1]!.split("; ").map((part) => {
      const [field, ...message] = part.split(": ");
      return message.length ? zatcaIssueText(t, { field: field!, message: message.join(": ") }) : part;
    });
    return t("service.missingDetails", { details: issues.join("; ") }) + added(m[2], rest);
  }],
  [new RegExp(`^Rejected by the tax authority: (.+?)${ADDED}`, "s"), (m, t, rest) =>
    t("service.rejected", { why: reason(m[1]!, rest) }) + added(m[2], rest)],
  [/^The tax authority refused this unit's credentials \(HTTP (\d+)\)$/, (m, t) => t("service.credentialsRefused", { status: m[1]! })],
  [/^([A-Za-z ]+?) could not be signed: (.+)$/s, (m, t, rest) =>
    STEPS[m[1]!] ? t("service.couldNotSign", { step: t(`service.${STEPS[m[1]!]}`), why: rest(m[2]!) }) : m[0]],
  [/^Send the (\d+) waiting document\(s\) of this unit first$/, (m, t) => t("service.sendFirst", { count: m[1]! })],
  [/^The new certificate is waiting: (\d+) document\(s\) signed with the current one have not been sent\. Send them, then resume$/, (m, t) =>
    t("service.certificateWaiting", { count: m[1]! })],
  [/^([A-Za-z -]+?): (the (?:tax authority|answer) [^(]+?)( \(.*\))?$/s, (m, t, rest) =>
    STEPS[m[1]!] ? `${t(`service.${STEPS[m[1]!]}`)}: ${rest(m[2]!)}${m[3] ?? ""}` : m[0]],
];

function whole(t: ZatcaTranslator, message: string): string | null {
  const key = SERVICE[message];
  if (key) return t(`service.${key}`);
  for (const [pattern, say] of PATTERNS) {
    const match = message.match(pattern);
    if (match) return say(match, t, (text) => zatcaText(t, text));
  }
  return null;
}

/** One message, or several joined with "; " as a held draft keeps them. */
export function zatcaText(t: ZatcaTranslator, message: string): string {
  const exact = whole(t, message);
  if (exact !== null) return exact;
  const parts = message.split("; ");
  const said: string[] = [];
  // The longest run of parts that is one known message: some messages hold a "; " themselves.
  for (let start = 0; start < parts.length; ) {
    let end = parts.length;
    let text: string | null = null;
    for (; end > start && text === null; end -= 1) {
      const candidate = parts.slice(start, end).join("; ");
      text = candidate === message ? null : whole(t, candidate);
    }
    said.push(text ?? parts[start]!);
    start = text === null ? start + 1 : end + 1;
  }
  return said.join("; ");
}

const FIELDS = new Set([
  "name", "vatNumber", "id", "value", "scheme", "address", "street", "additionalStreet", "buildingNumber",
  "plotIdentification", "district", "city", "postalZone", "region", "countryCode", "supplyDate", "note",
  "orderReference", "paymentTerms", "notes", "purchaseOrderRef", "reason", "amount", "unit", "vatRate", "quantity",
  "unitPrice", "discount", "issueDate", "number", "profile", "vatStatus", "residency", "legalNameEn", "legalNameAr",
  "streetEn", "streetAr", "districtEn", "districtAr", "cityEn", "cityAr", "businessCategory", "branchName",
  "idScheme", "idNumber", "otp", "total", "lines",
  "kind", "paymentMeansCode", "uuid", "issueTime", "icv", "previousHash", "chargedTotal", "seller", "reference",
]);
const GROUPS: Record<string, string> = { seller: "seller", buyer: "buyer", buyerDetails: "buyer", lines: "line", reference: "reference" };

export function zatcaFieldLabel(t: ZatcaTranslator, field: string): string {
  const segments = field.split(".");
  const group = segments.length > 1 ? GROUPS[segments[0]!] : undefined;
  if (group) segments.shift();
  const position = /^\d+$/.test(segments[0] ?? "") ? Number(segments.shift()) + 1 : null;
  const names = segments.filter((part) => part !== "address" || segments.length === 1);
  const label = names.map((name) => (FIELDS.has(name) ? t(`fields.${name}`) : name)).join(" ");
  return group ? `${t(`groups.${group}`, position === null ? {} : { number: position })} - ${label}` : label;
}

const RULES: Record<string, string> = {
  "Required": "required",
  "Must be written in Arabic": "arabic",
  "Must be SA": "saudi",
  "Must be 15 digits, starting and ending with 3": "vatNumber",
  "A commercial registration number is 10 digits": "crn",
  "A 700 number is 10 digits starting with 7": "seven00",
  "Letters and digits only, up to 15": "lettersDigits",
  "A VAT number or another buyer ID is required": "buyerId",
  "Required on a tax invoice": "requiredOnTaxInvoice",
  "Contains a character XML cannot carry": "xmlCharacter",
  "The supplier has no tax profile": "noProfile",
  "Say whether the supplier is registered for VAT": "sayVat",
  "Say whether the supplier is resident in Saudi Arabia": "sayResidency",
  "Not a date": "notDate",
  "Only the standard rate of 15% is supported": "standardRate",
  "6 digits": "sixDigits",
  "A national ID is 10 digits starting with 1": "nationalId",
  "An Iqama number is 10 digits starting with 2": "iqama",
  "A TIN is 10 digits starting with 3": "tin",
  "At least one line is required": "linesRequired",
  "Must be above zero, below a billion, with at most 6 decimals": "quantityRange",
  "Must be a whole, non-negative number of halalas": "halalas",
  "Cannot exceed quantity times unit price": "discountTooLarge",
  "The total is too large": "totalTooLarge",
  "Must be 388, 381 or 383": "documentKind",
  "Must be STANDARD or SIMPLIFIED": "invoiceProfile",
  "Must be 10, 30, 42, 48 or 1": "paymentMeans",
  "Must be a version 4 UUID": "uuid",
  "Must be a date, yyyy-MM-dd": "date",
  "Cannot be in the future": "future",
  "Must be HH:mm:ss": "time",
  "Must be a whole number from 1": "counter",
  "Must be the first previous hash or a 44-character base64 hash": "previousHash",
  "A credit or debit note must name the original invoice": "noteReference",
  "Cannot be after the issue date of the note": "noteDate",
  "Differs from the invoice total by more than rounding": "chargedTotal",
  "Differs from the signing unit's VAT number": "unitVat",
};

function rule(t: ZatcaTranslator, message: string): string {
  if (RULES[message]) return t(`rules.${RULES[message]}`);
  const digits = message.match(/^Must be (\d+) digits$/);
  if (digits) return t("rules.digits", { count: digits[1]! });
  const bytes = message.match(/^Must be at most (\d+) bytes in UTF-8$/);
  if (bytes) return t("rules.maxBytes", { max: bytes[1]! });
  const characters = message.match(/^Must be at most (\d+) characters$/);
  if (characters) return t("rules.maxCharacters", { max: characters[1]! });
  const between = message.match(/^(?:Must be )?(\d+) to (\d+) characters$/);
  if (between) return t("rules.between", { min: between[1]!, max: between[2]! });
  const oneOf = message.match(/^(?:Scheme must|Must) be one of (.+)$/);
  if (oneOf) return t("rules.oneOf", { list: oneOf[1]! });
  return zatcaText(t, message);
}

export const zatcaIssueText = (t: ZatcaTranslator, issue: { field: string; message: string }): string =>
  `${zatcaFieldLabel(t, issue.field)}: ${rule(t, issue.message)}`;

/** One result of a compliance run: the service names the step, the rest is the authority's words. */
export function zatcaCheckText(t: ZatcaTranslator, message: string): string {
  const at = message.indexOf(": ");
  const step = STEPS[message.slice(0, at)];
  return step ? `${t(`service.${step}`)}${message.slice(at)}` : message;
}
