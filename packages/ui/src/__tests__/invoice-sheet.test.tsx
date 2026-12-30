// @ts-expect-error This package has no react-dom types; the portals that render the sheet do.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { InvoiceView } from "@avenick/utils/invoice-view";
import { encodeQr } from "@avenick/utils/qr-matrix";
import { InvoiceSheet } from "../invoice-sheet";

const address = {
  street: "شارع تجريبي",
  additionalStreet: null,
  buildingNumber: "1234",
  plotIdentification: "5678",
  district: "حي تجريبي",
  city: "الرياض",
  postalZone: "12345",
  region: null,
  countryCode: "SA",
};
const invoice: InvoiceView = {
  id: "cinvoice001",
  documentId: "cdocument01",
  kind: "INVOICE",
  profile: "SIMPLIFIED",
  status: "REPORTED",
  locked: true,
  isTest: false,
  environment: "PRODUCTION",
  number: "INV-000007",
  uuid: "00000000-0000-4000-8000-000000000001",
  orderNumber: "ORD-1001",
  issueDate: "2026-12-30",
  issueTime: "14:05:09",
  supplyDate: "2026-12-29",
  currency: "SAR",
  paymentMeans: "30",
  purchaseOrderRef: "PO-55",
  notes: "A note",
  paymentTerms: "Net 30",
  bankDetails: "Example Bank\nAccount 0000",
  footerNote: "Thank you",
  seller: {
    nameEn: "Example Supplier",
    nameAr: "مورد تجريبي",
    vatNumber: "399999999900003",
    id: { scheme: "CRN", value: "1010101010" },
    address,
    addressEn: { ...address, street: "Example Street", district: "Example District", city: "Riyadh" },
  },
  buyer: { nameEn: "Example Buyer", nameAr: null, vatNumber: null, id: null, address: null, addressEn: null },
  thirdParty: false,
  reference: null,
  lines: [
    {
      nameEn: "Test Item <One>",
      nameAr: "صنف تجريبي",
      sku: "SKU-1",
      quantity: 2,
      unitPrice: "1000.00",
      discount: "0.00",
      taxable: "2000.00",
      vatRate: "15",
      vatAmount: "300.00",
      total: "2300.00",
    },
  ],
  totals: { beforeDiscount: "2000.00", discount: "0.00", taxable: "2000.00", vat: "300.00", total: "2300.00", rounding: "0.00" },
  qr: "QRTEXT+base64/abc=",
};
const render = (patch: Partial<InvoiceView> = {}, props: { qr?: React.ReactNode; platformName?: string } = {}) =>
  renderToStaticMarkup(<InvoiceSheet invoice={{ ...invoice, ...patch }} platformName="Example Market" {...props} />);

describe("InvoiceSheet", () => {
  it("prints the parties, lines and totals in English and Arabic", () => {
    const html = render();
    for (const text of [
      "Simplified tax invoice", "فاتورة ضريبية مبسطة", "Invoice number", "رقم الفاتورة", "INV-000007", "2026-12-30", "14:05:09",
      "Supply date", "تاريخ التوريد", "ORD-1001", "Bank transfer", "PO-55",
      "Example Supplier", "مورد تجريبي", "Building 1234, Example Street, Example District, Riyadh 12345, Additional no. 5678, Saudi Arabia",
      "مبنى 1234، شارع تجريبي، حي تجريبي، الرياض 12345، الرقم الإضافي 5678، المملكة العربية السعودية",
      "399999999900003", "1010101010", "Example Buyer",
      "Test Item &lt;One&gt;", "صنف تجريبي", "SKU-1", "2,300.00", "Total including VAT", "الإجمالي شامل الضريبة",
      "Net 30", "Example Bank", "Thank you", "A note", "Sold through Example Market", invoice.uuid!,
    ]) {
      expect(html).toContain(text);
    }
    expect(html).not.toMatch(/<img|src=|href=/);
  });

  it("draws the QR text as one black path on white, with a four module quiet zone", () => {
    const html = render();
    const matrix = encodeQr(invoice.qr!);
    const side = matrix.length + 8;
    expect(html).toContain(`viewBox="0 0 ${side} ${side}"`);
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="QR code of this document · رمز الاستجابة السريعة لهذا المستند"');
    expect(html).toContain(`<rect width="${side}" height="${side}" fill="#fff"></rect>`);
    expect(html.match(/<path /g)).toHaveLength(1);
    expect(html).toContain("Scan to check");
    expect(html).not.toContain("QRTEXT");

    // The path, read back run by run, is the matrix and nothing else.
    const d = /<path d="([^"]+)" fill="#000"/.exec(html)![1]!;
    const drawn = Array.from({ length: side }, () => Array<boolean>(side).fill(false));
    const run = /M(\d+) (\d+)h(\d+)v1h-\3z/g;
    for (const [, x, y, length] of d.matchAll(run)) {
      drawn[Number(y)]!.fill(true, Number(x), Number(x) + Number(length));
    }
    expect(d.replace(run, "")).toBe("");
    const expected = drawn.map((_, y) => drawn.map((__, x) => matrix[y - 4]?.[x - 4] ?? false));
    expect(drawn).toEqual(expected);
  });

  it("prints the QR text when it is too long to draw", () => {
    const long = "Q".repeat(2332);
    const html = render({ qr: long });
    expect(html).toContain(long);
    expect(html).toContain("QR code text");
    expect(html).not.toContain("<svg");
  });

  it("shows the picture it is given instead of drawing one", () => {
    const html = render({}, { qr: <svg data-testid="qr" /> });
    expect(html).toContain('data-testid="qr"');
    expect(html).not.toContain("<path");
    expect(html).not.toContain("QRTEXT");
  });

  it("says a draft is not a tax invoice and gives it no number or QR", () => {
    const html = render({ status: "DRAFT", locked: false, documentId: null, number: null, uuid: null, qr: null, issueDate: null, issueTime: null });
    expect(html).toContain("Draft: not a tax invoice");
    expect(html).toContain("مسودة وليست فاتورة ضريبية");
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("UUID");
  });

  it("says a test document is not a tax invoice", () => {
    expect(render({ isTest: true, environment: "SIMULATION" })).toContain("Test document: not a tax invoice");
    expect(render()).not.toContain("Test document");
  });

  it("warns until a standard invoice is cleared, and when a document is refused", () => {
    const warning = "Not yet cleared by the tax authority";
    expect(render({ profile: "STANDARD", status: "PENDING" })).toContain(warning);
    expect(render({ profile: "STANDARD", status: "CLEARED" })).not.toContain(warning);
    expect(render({ status: "PENDING" })).not.toContain(warning);
    expect(render({ status: "REJECTED" })).toContain("Refused by the tax authority");
  });

  // Clearance switched off: the invoice was reported instead, and is accepted.
  it("says nothing about waiting for clearance on a reported standard invoice", () => {
    const html = render({ profile: "STANDARD", status: "REPORTED" });
    expect(html).not.toContain("Not yet cleared");
    expect(html).not.toContain('role="note"');
  });

  it("says a voided note was never sent, not that the authority refused it", () => {
    for (const profile of ["SIMPLIFIED", "STANDARD"] as const) {
      const html = render({ kind: "CREDIT_NOTE", profile, status: "REJECTED", voided: true });
      expect(html).toContain("Voided and never sent to the tax authority: not a tax document");
      expect(html).toContain("ملغى ولم يُرسل إلى الهيئة، وليس مستنداً ضريبياً");
      expect(html).not.toContain("Refused by the tax authority");
      expect(html).not.toContain("مرفوض من الهيئة");
    }
  });

  it("states that the platform issued it on the supplier's behalf", () => {
    expect(render()).not.toContain("on behalf of");
    const html = render({ thirdParty: true });
    expect(html).toContain("Issued by Example Market on behalf of Example Supplier");
    expect(html).toContain("صادرة من Example Market نيابة عن مورد تجريبي");
  });

  it("names the invoice a credit note corrects", () => {
    const html = render({ kind: "CREDIT_NOTE", reference: { number: "INV-000002", issueDate: "2026-12-01", reason: "Damaged" } });
    for (const text of ["Simplified credit note", "إشعار دائن", "INV-000002", "2026-12-01", "Damaged"]) expect(html).toContain(text);
  });
});
