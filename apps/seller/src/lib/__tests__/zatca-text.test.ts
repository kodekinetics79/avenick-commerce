import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { itemHoldReasons, orderHoldReasons, profileIssues, supplierHoldReason } from "@avenick/database";
import en from "../../../messages/en.json";
import ar from "../../../messages/ar.json";
import { withZatcaMessages } from "@avenick/utils/zatca-messages";
import { zatcaCheckText, zatcaFieldLabel, zatcaIssueText, zatcaText } from "@avenick/utils/zatca-text";

const translator = (messages: object) => (key: string, values: Record<string, string | number> = {}) => {
  const found = key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], messages);
  if (typeof found !== "string") throw new Error(`Missing message ${key}`);
  return found.replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? `{${name}}`));
};
const english = translator(withZatcaMessages(en.sellerInvoicing, "en"));
const arabic = translator(withZatcaMessages(ar.sellerInvoicing, "ar"));
const latin = /[A-Za-z]{3,}/;

const order = {
  currency: "USD",
  shippingAddress: { country: "AE" },
  shippingAmount: 100,
  shippingVatAmount: 1,
  total: 999,
  items: [{ total: 10 }],
} as never;
const unfilled = {
  vatStatus: "UNKNOWN",
  residency: "UNKNOWN",
  countryCode: "AE",
  legalNameAr: "Latin only",
  streetEn: "x".repeat(200),
  idScheme: "XXX",
} as never;

const holds = [
  ...orderHoldReasons(order),
  ...orderHoldReasons({ ...(order as object), shippingVatAmount: null } as never),
  ...itemHoldReasons([{ nameAr: "", vatRate: "5" }, { nameAr: "ا", vatRate: "15" }]),
  ...["residency", "vat", "platform"].map((kind) =>
    supplierHoldReason(kind === "platform" ? "PLATFORM" : "cseller0001", null) ?? "",
  ),
  "The seller has no tax profile",
  "The seller's residency is not confirmed",
  "A non-resident seller cannot be invoiced automatically",
  "The seller's VAT registration is not confirmed",
  "The seller's VAT status is awaiting admin verification",
  "The seller is now supplied by the platform, not under its own name",
  "The supplier has no active signing unit",
  "Paid before the signing unit was activated; issue it by hand",
  "Accept platform invoicing in the tax settings, or issue this invoice yourself",
  "Accept platform invoicing in the tax settings so this credit note can be issued",
  "The invoice could not be issued automatically; issue it by hand to see why",
  "Invoice not found",
  "The invoice has already been issued",
  "A cancelled order is not invoiced",
  "The credit note for the previous invoice has not been accepted yet; issue the new invoice after that",
  "This draft was written before the current invoicing rules",
  "This draft was written before the current invoicing rules; it has been drafted again, so check it and issue it",
  "This draft was written before the current invoicing rules; it could not be drafted again",
  "The signing unit belongs to another VAT number",
  "The signing unit belongs to another supplier",
  "The document could not be signed; check the signing unit",
  "An issued invoice cannot be edited; correct it with a credit note",
  "A reason of up to 127 characters is required",
  "The amount is not a number",
  "The amount must be above zero",
  "The amount is more than is left to credit on this invoice",
  "Only an issued invoice can be credited",
  "The invoice has already been credited in full",
  "A completed refund on this invoice has no credit note yet; make that one first",
  "Only an issued invoice can be corrected",
  "A cancelled order is not invoiced again",
  "A credit note could not be issued: refund cref0001 could not be matched to an invoice; credit it by hand",
  "A credit note could not be issued: an unexpected error occurred; create it by hand",
  "A credit note made by hand was voided with the rejected invoice: SIM-CRN-000002; make it again if it is still owed",
  "Only a VAT registered supplier can connect a signing unit",
  "For a VAT group member, enter the member's 10-digit TIN as the branch name",
  "Complete the tax profile before connecting a unit",
  "The unit changed while it was being connected; start again",
  "A new one-time code is needed to connect this unit",
  "Send the 3 waiting document(s) of this unit first",
  "The one-time code is 6 digits",
  "Encryption is not configured on the server",
  "This unit is active; confirm that it should be replaced",
  "There is no signing unit to resume",
  "The VAT number changed. A new one-time code is needed to connect this unit",
  "There is no signing unit to disconnect",
  "Document not found",
  "The new certificate is waiting: 2 document(s) signed with the current one have not been sent. Send them, then resume",
  "The one-time code was not accepted: the tax authority refused it",
  "The production certificate was not issued: the tax authority could not be reached; try again",
  "Simplified credit note: the answer could not be read",
  "The supplier has no active signing unit; A product has no Arabic name",
].filter(Boolean);

describe("service messages in the seller's language", () => {
  it.each(holds)("translates %s", (message) => {
    expect(() => zatcaText(english, message)).not.toThrow();
    const translated = zatcaText(arabic, message);
    expect(translated).not.toBe(message);
    // What may stay in Latin script is a number, a reference or a name the authority used.
    expect(translated.replace(/SIM-CRN-\d+|cref\d+|TIN/g, "")).not.toMatch(latin);
  });

  it("translates each missing field of the profile", () => {
    const issues = profileIssues(unfilled);
    expect(issues.length).toBeGreaterThan(10);
    for (const issue of [...issues, ...profileIssues(null)]) {
      expect(zatcaIssueText(arabic, issue).replace(/CRN|MOM|MLS|SAG|OTH|SA|UTF|TIN/g, "")).not.toMatch(latin);
    }
  });

  it("translates the missing details of a document", () => {
    const message =
      "The document is missing details. buyer.address.plotIdentification: Required; supplyDate: Required on a tax invoice; lines.0.name: Must be 3 to 1000 characters; buyer.id: A VAT number or another buyer ID is required";
    expect(zatcaText(arabic, message)).not.toMatch(latin);
    expect(zatcaText(english, message)).toContain("Buyer");
  });

  it("keeps words it does not know, and the authority's own", () => {
    expect(zatcaText(english, "Something entirely new")).toBe("Something entirely new");
    expect(zatcaText(english, "Rejected by the tax authority: BR-KSA-98 Bad value; BR-CO-15 Total")).toContain(
      "BR-KSA-98 Bad value; BR-CO-15 Total",
    );
    expect(zatcaText(english, "The one-time code was not accepted: the tax authority refused it (X1 No; X2 Nope)")).toContain(
      "(X1 No; X2 Nope)",
    );
  });
});

const services = fileURLToPath(new URL("../../../../../packages/database/src", import.meta.url));

/** What stands for each blank of a message when it is tried out. Anything else is a number. */
const BLANKS: Record<string, string> = {
  why: "X1",
  outcome: "it could not be drafted again",
  summary: "supplyDate: Required on a tax invoice",
  field: "notes",
  label: "Standard invoice",
  noun: "invoice",
  names: "SIM-CRN-000002",
  "note.number": "SIM-CRN-000002",
  refundId: "cref0001",
  'schemes.join(", ")': "CRN, TIN",
  'ID_SCHEMES.join(", ")': "CRN, TIN",
};

/** The value a name was given, when it is a constant in reach and not a parameter. */
function given(name: ts.Identifier): ts.Expression | undefined {
  for (let at: ts.Node | undefined = name; at; at = at.parent) {
    if (ts.isFunctionLike(at) && at.parameters.some((parameter) => parameter.name.getText() === name.text)) return undefined;
    if (!ts.isBlock(at) && !ts.isSourceFile(at)) continue;
    for (const statement of at.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      const found = statement.declarationList.declarations.find((declaration) => declaration.name.getText() === name.text);
      if (found) return found.initializer;
    }
  }
  return undefined;
}

function filled(node: ts.Expression): string {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node)) {
    return node.head.text + node.templateSpans.map((span) => filled(span.expression) + span.literal.text).join("");
  }
  // The other branch and the fallback are the ones that carry words.
  if (ts.isConditionalExpression(node)) return filled(node.whenFalse);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.BarBarToken) return filled(node.right);
  const value = ts.isIdentifier(node) ? given(node) : undefined;
  return value ? filled(value) : (BLANKS[node.getText()] ?? "7");
}

/** Every sentence written in the invoicing services and the document checks, but for logs and thrown bugs. */
function written(): string[] {
  const found = new Set<string>();
  const files = readdirSync(`${services}/services`)
    .filter((name) => /^zatca-.*\.ts$/.test(name))
    .map((name) => `services/${name}`);
  for (const file of [...files, "zatca/model.ts"]) {
    const visit = (node: ts.Node): void => {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isTypeNode(node)) return;
      if (ts.isTaggedTemplateExpression(node)) return;
      if (ts.isCallExpression(node) && node.expression.getText().startsWith("console.")) return;
      if (ts.isNewExpression(node) && node.expression.getText() === "Error") return;
      if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) {
        // A template that only joins other values has no words of its own, and one word alone is a key.
        const own = ts.isTemplateExpression(node)
          ? [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join("|")
          : node.text;
        const message = filled(node);
        if (message.includes(" ") && /[A-Za-z]{3,}/.test(own)) found.add(message);
      }
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(file, readFileSync(`${services}/${file}`, "utf8"), ts.ScriptTarget.Latest, true));
  }
  return [...found];
}

/** Written by the services and never put in front of a seller as it stands. */
const NOT_SHOWN = new Set([
  // Line names and reasons that are part of a signed document.
  "Delivery / التوصيل",
  "Refund / استرداد مبلغ",
  "Order cancelled",
  "Goods returned and refunded",
  // Parts of longer messages, which are tried whole.
  "the tax authority rejected credit note",
  "A credit note made by hand was voided with the rejected invoice",
  "7 document(s) signed with the current one have not been sent",
  "credit note",
  "debit note",
  // Turned into the field's own message before it is shown.
  "notes is too long",
  // No seller screen sends a source id.
  "The credit note needs a source id of letters, digits, dots and dashes",
  'A source id may not start with "correction-" or "order-"',
  // Names of the retry sweeps in the server log.
  "orders without drafts",
  "missed invoices",
  "missed credit notes",
  "waiting certificates",
]);
/** What the authority's answer is reported against; never shown without the answer. */
const STEP_NAMES = new Set(["The one-time code was not accepted", "The production certificate was not issued"]);
const COMPLIANCE_STEPS = ["Standard", "Simplified"].flatMap((profile) =>
  ["invoice", "credit note", "debit note"].map((noun) => `${profile} ${noun}`),
);

const latinLeft = (translated: string) =>
  translated.replace(/SIM-CRN-\d+|cref\d+|base64|HTTP|TIN|CRN|UTF|XML|UUID|HH:mm:ss|yyyy-MM-dd|STANDARD|SIMPLIFIED/g, "");
/** As a held draft, a unit's last error or a missing detail would show it. */
const shown = (message: string) => zatcaIssueText(arabic, { field: "supplyDate", message });

describe("every message the services can write", () => {
  const messages = written();

  it("is found in the services", () => {
    expect(messages.length).toBeGreaterThan(100);
    expect(messages).toContain("The tax authority refused this unit's credentials (HTTP 7)");
  });

  it("has Arabic words", () => {
    const untranslated = messages
      .filter((message) => !NOT_SHOWN.has(message))
      .map((message) => (STEP_NAMES.has(message) ? `${message}: the tax authority refused it` : message))
      .filter((message) => latin.test(latinLeft(shown(message))));
    expect(untranslated).toEqual([]);
  });

  it.each(COMPLIANCE_STEPS)("names the %s of a compliance run", (step) => {
    for (const message of [`${step}: the answer could not be read`, `${step} could not be signed: Unknown error`]) {
      expect(latinLeft(zatcaText(arabic, message))).not.toMatch(latin);
    }
    const check = zatcaCheckText(arabic, `${step}: Example words of the authority`);
    expect(latinLeft(check.replace("Example words of the authority", ""))).not.toMatch(latin);
    expect(check).toContain("Example words of the authority");
    expect(zatcaCheckText(english, `${step}: X1`)).toContain(": X1");
  });

  it("leaves a check it did not prefix as written", () => {
    expect(zatcaCheckText(arabic, "Example: words")).toBe("Example: words");
    expect(zatcaCheckText(arabic, "Example words")).toBe("Example words");
  });

  it("labels every field a document check can name", () => {
    const fields = [
      "kind", "profile", "paymentMeansCode", "number", "uuid", "issueDate", "issueTime", "icv", "previousHash",
      "seller", "seller.name", "seller.vatNumber", "seller.id", "seller.id.scheme", "seller.id.value", "seller.address",
      "seller.address.plotIdentification", "buyer.name", "buyer.id", "buyer.address", "buyer.address.region",
      "supplyDate", "note", "orderReference", "reference", "reference.number", "reference.issueDate",
      "reference.reason", "lines", "lines.0.name", "lines.0.vatRate", "lines.0.quantity", "lines.0.unitPrice",
      "lines.0.discount", "chargedTotal",
    ];
    for (const field of fields) expect(zatcaFieldLabel(arabic, field), field).not.toMatch(latin);
  });

  const unmatched = "A credit note could not be issued: refund cref0001 could not be matched to an invoice; credit it by hand";
  const voided = "A credit note made by hand was voided with the rejected invoice: SIM-CRN-000002; make it again if it is still owed";

  it.each([
    `Rejected by the tax authority: no reason given; ${voided}`,
    `Rejected by the tax authority: no reason given; ${unmatched}`,
    `A credit note could not be issued: the tax authority rejected credit note SIM-CRN-000003: no reason given; ${unmatched}`,
    `The document is missing details. supplyDate: Required on a tax invoice; ${unmatched}`,
  ])("translates a refusal with what was added after it: %s", (message) => {
    expect(latinLeft(zatcaText(arabic, message))).not.toMatch(latin);
    if (message.includes("cref0001")) expect(zatcaText(english, message)).toContain("cref0001");
  });

  it("keeps the authority's words before what was added after them", () => {
    const said = zatcaText(arabic, `Rejected by the tax authority: BR-CO-15 Total; BR-KSA-98 Bad value; ${voided}`);
    expect(said).toContain("BR-CO-15 Total; BR-KSA-98 Bad value");
    expect(said).not.toContain("make it again");
  });
});
