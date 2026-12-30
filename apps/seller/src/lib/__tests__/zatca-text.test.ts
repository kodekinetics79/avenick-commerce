import { describe, expect, it } from "vitest";
import { itemHoldReasons, orderHoldReasons, profileIssues, supplierHoldReason } from "@avenick/database";
import en from "../../../messages/en.json";
import ar from "../../../messages/ar.json";
import { zatcaIssueText, zatcaText } from "@/lib/zatca-text";

const translator = (messages: typeof en) => (key: string, values: Record<string, string | number> = {}) => {
  const found = key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], messages.sellerInvoicing);
  if (typeof found !== "string") throw new Error(`Missing message ${key}`);
  return found.replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? `{${name}}`));
};
const english = translator(en);
const arabic = translator(ar as typeof en);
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
