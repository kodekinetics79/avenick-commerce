import { describe, expect, it } from "vitest";
import { formatAmount, percentOf, toHalalas } from "../zatca/money";
import {
  FIRST_PREVIOUS_HASH,
  computeTotals,
  riyadhDateTime,
  validateModel,
  type ZatcaDocumentModel,
  type ZatcaLine,
} from "../zatca/model";
import { SIGNATURE_INSERT_BEFORE, buildInvoiceXml } from "../zatca/invoice-xml";
import { el, serialize } from "../zatca/xml";

// All parties and numbers below are invented test data.
const seller: ZatcaDocumentModel["seller"] = {
  name: "Example Seller Trading Company",
  vatNumber: "399999999900003",
  id: { scheme: "CRN", value: "1010000000" },
  address: {
    street: "King Fahd Road",
    buildingNumber: "1234",
    plotIdentification: "5678",
    district: "Al Olaya",
    city: "Riyadh",
    postalZone: "12213",
    countryCode: "SA",
  },
};

const buyer: NonNullable<ZatcaDocumentModel["buyer"]> = {
  name: "Example Buyer Company",
  vatNumber: "399999999800003",
  address: {
    street: "Prince Sultan Street",
    buildingNumber: "3456",
    plotIdentification: "7890",
    district: "Al Rawdah",
    city: "Jeddah",
    postalZone: "23435",
    region: "Makkah",
    countryCode: "SA",
  },
};

const line: ZatcaLine = { name: "Example product", quantity: 2, unitPrice: 10000, discount: 0, vatRate: 15 };

function standard(overrides: Partial<ZatcaDocumentModel> = {}): ZatcaDocumentModel {
  return {
    kind: "388",
    profile: "STANDARD",
    number: "INV-000001",
    uuid: "8e6000cf-1a98-4174-b3e7-b5d5954bc10d",
    issueDate: "2026-12-01",
    issueTime: "13:45:00",
    icv: 1,
    previousHash: FIRST_PREVIOUS_HASH,
    seller,
    buyer,
    supplyDate: "2026-12-01",
    paymentMeansCode: "30",
    lines: [line],
    ...overrides,
  };
}

const simplified = (overrides: Partial<ZatcaDocumentModel> = {}) =>
  standard({ profile: "SIMPLIFIED", buyer: undefined, supplyDate: undefined, paymentMeansCode: "48", ...overrides });

const creditNote = (overrides: Partial<ZatcaDocumentModel> = {}) =>
  standard({
    kind: "381",
    number: "CRN-000002",
    icv: 2,
    supplyDate: undefined,
    orderReference: "PO-77",
    reference: { number: "INV-000001", issueDate: "2026-12-01", reason: "Goods returned" },
    ...overrides,
  });

/** Names of the root element's direct children, in document order. */
function rootChildren(xml: string): string[] {
  const names: string[] = [];
  let depth = 0;
  for (const [, closing, name] of xml.matchAll(/<(\/?)([A-Za-z:]+)[^>]*>/g)) {
    if (closing) depth -= 1;
    else {
      if (depth === 1) names.push(name!);
      depth += 1;
    }
  }
  return names;
}

const fields = (model: ZatcaDocumentModel) => validateModel(model).map((issue) => issue.field);

describe("money", () => {
  it("rounds half-up, away from zero, on the decimal text", () => {
    expect(toHalalas("1.005")).toBe(101);
    expect(toHalalas("-1.005")).toBe(-101);
    expect(toHalalas(1.005)).toBe(101);
    expect(toHalalas("1.0049999999")).toBe(100);
    expect(toHalalas("115")).toBe(11500);
    expect(toHalalas({ toString: () => "86.09" })).toBe(8609);
    expect(Object.is(toHalalas("-0.001"), 0)).toBe(true);
  });

  it("reads the exponent form Prisma Decimal can print", () => {
    expect(toHalalas("5e-3")).toBe(1);
    expect(toHalalas("1.2e+3")).toBe(120000);
    expect(toHalalas(1e-7)).toBe(0);
  });

  it("refuses values that are not decimal amounts", () => {
    for (const bad of ["", "abc", "1,5", "NaN", "Infinity", NaN, Infinity]) {
      expect(() => toHalalas(bad)).toThrow();
    }
    expect(() => toHalalas("900719925474099999")).toThrow();
  });

  it("formats halalas with two decimals", () => {
    expect(formatAmount(11500)).toBe("115.00");
    expect(formatAmount(-1)).toBe("-0.01");
    expect(formatAmount(0)).toBe("0.00");
    expect(formatAmount(5)).toBe("0.05");
    expect(() => formatAmount(1.5)).toThrow();
  });

  it("takes a percentage half-up", () => {
    expect(percentOf(10, 15)).toBe(2);
    expect(percentOf(-10, 15)).toBe(-2);
    expect(percentOf(8609, 15)).toBe(1291);
  });
});

describe("totals", () => {
  const tiny: ZatcaLine = { name: "Sticker", quantity: 1, unitPrice: 10, discount: 0, vatRate: 15 };

  it("computes VAT on the category total and reports the gap to the charged total as rounding", () => {
    const totals = computeTotals(standard({ lines: [tiny, tiny, tiny], chargedTotal: 36 }));
    expect(totals.lines.map((l) => l.tax)).toEqual([2, 2, 2]);
    expect(totals).toMatchObject({
      lineExtension: 30,
      allowance: 0,
      taxExclusive: 30,
      tax: 5,
      taxInclusive: 35,
      rounding: 1,
      payable: 36,
    });
  });

  it("subtracts the line discount and rounds a fractional quantity half-up", () => {
    const totals = computeTotals(
      standard({ lines: [{ name: "Cable", quantity: 2.5, unitPrice: 333, discount: 33, vatRate: 15 }] }),
    );
    expect(totals.lines).toEqual([{ net: 800, discount: 33, tax: 120, gross: 920 }]);
    expect(totals).toMatchObject({ lineExtension: 833, allowance: 33, taxExclusive: 800 });
    expect(totals.rounding).toBe(0);
    expect(totals.payable).toBe(920);
  });
});

describe("charged total below the computed total", () => {
  const item = (unitPrice: number, quantity = 1, discount = 0): ZatcaLine => ({
    name: "Sticker",
    quantity,
    unitPrice,
    discount,
    vatRate: 15,
  });
  const withVat = (net: number) => net + percentOf(net, 15);

  it("states what was charged, taking the difference as extra line discount", () => {
    const model = standard({ lines: [item(9), item(9), item(9)], chargedTotal: 30 });
    const totals = computeTotals(model);
    expect(totals).toMatchObject({ lineExtension: 27, allowance: 1, taxExclusive: 26, tax: 4 });
    expect(totals).toMatchObject({ taxInclusive: 30, rounding: 0, payable: 30 });
    expect(totals.lines.map((l) => [l.net, l.discount])).toEqual([
      [8, 1],
      [9, 0],
      [9, 0],
    ]);
  });

  it("shows the difference in the document allowance, leaving the lines as listed", () => {
    const model = standard({ lines: [item(333), item(10000, 2)], chargedTotal: 23381 });
    expect(computeTotals(model)).toMatchObject({ lineExtension: 20333, allowance: 2, taxExclusive: 20331 });
    expect(computeTotals(model)).toMatchObject({ tax: 3050, rounding: 0, payable: 23381 });
    const xml = buildInvoiceXml(model);
    expect(xml).toContain(
      '<cbc:LineExtensionAmount currencyID="SAR">200.00</cbc:LineExtensionAmount><cac:TaxTotal><cbc:TaxAmount currencyID="SAR">30.00</cbc:TaxAmount><cbc:RoundingAmount currencyID="SAR">230.00</cbc:RoundingAmount></cac:TaxTotal>',
    );
    expect(xml).toContain('<cbc:Amount currencyID="SAR">0.02</cbc:Amount><cac:TaxCategory>');
    expect(xml).toContain('<cbc:TaxableAmount currencyID="SAR">203.31</cbc:TaxableAmount>');
    expect(xml).toContain('<cbc:PayableAmount currencyID="SAR">233.81</cbc:PayableAmount>');
    expect(xml).not.toContain("PayableRoundingAmount");
  });

  it("rounds up the halala that no discount can reach", () => {
    // 3 halalas carry no VAT and 4 carry one, so a total of 4 does not exist.
    const totals = computeTotals(standard({ lines: [item(4)], chargedTotal: 4 }));
    expect(totals).toMatchObject({ lineExtension: 4, allowance: 1, taxExclusive: 3 });
    expect(totals).toMatchObject({ tax: 0, taxInclusive: 3, rounding: 1, payable: 4 });
  });

  it("spills to the next largest line rather than taking a line below zero", () => {
    const model = standard({ lines: [item(2), item(2), item(2)], chargedTotal: 3 });
    expect(validateModel(model)).toEqual([]);
    const totals = computeTotals(model);
    expect(totals.lines.map((l) => [l.net, l.discount])).toEqual([
      [0, 2],
      [1, 1],
      [2, 0],
    ]);
    expect(totals).toMatchObject({ lineExtension: 6, allowance: 3, taxExclusive: 3, payable: 3, rounding: 0 });
  });

  it("holds its sums for every small combination of lines and charges", () => {
    const options = [item(0), item(1), item(2), item(9), item(13), item(10, 3, 1), item(7, 3), item(333, 2.5), item(10000, 1, 7)];
    const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
    const amounts = (xml: string, pattern: RegExp) => [...xml.matchAll(pattern)].map((m) => toHalalas(m[1]!));
    const stated = (xml: string, name: string) =>
      amounts(xml, new RegExp(`<cac:LegalMonetaryTotal>.*?<cbc:${name} currencyID="SAR">([\\d.]+)<`, "g"));
    let checked = 0;

    for (const a of options) {
      for (const b of options) {
        for (const lines of [[a], [a, b], [a, b, a]]) {
          const listed = computeTotals(standard({ lines }));
          // The whole range validateModel accepts: a halala a line, plus one.
          for (let below = -(lines.length + 1); below <= lines.length + 1; below += 1) {
            const chargedTotal = listed.taxInclusive - below;
            if (chargedTotal < 0) continue;
            const model = standard({ lines, chargedTotal });
            expect(validateModel(model)).toEqual([]);
            const totals = computeTotals(model);
            const nets = totals.lines.map((l) => l.net);
            const discounts = totals.lines.map((l) => l.discount);
            const beforeDiscount = totals.lines.map((l) => l.net + l.discount);

            expect(totals.payable).toBe(chargedTotal);
            expect(totals.rounding).toBeGreaterThanOrEqual(0);
            expect(Math.min(...nets)).toBeGreaterThanOrEqual(0);
            expect(totals.lineExtension).toBe(sum(beforeDiscount));
            expect(totals.allowance).toBe(sum(discounts));
            expect(totals.taxExclusive).toBe(totals.lineExtension - totals.allowance);
            expect(totals.tax).toBe(percentOf(totals.taxExclusive, 15));
            expect(totals.taxInclusive).toBe(totals.taxExclusive + totals.tax);
            expect(totals.payable).toBe(totals.taxInclusive + totals.rounding);
            totals.lines.forEach((l, i) => {
              expect(l.discount).toBeGreaterThanOrEqual(lines[i]!.discount);
              expect([l.tax, l.gross]).toEqual([percentOf(l.net, 15), l.net + percentOf(l.net, 15)]);
            });
            // The smallest possible discount: one halala less would overshoot the charge.
            if (below > 0) expect(withVat(totals.taxExclusive + 1)).toBeGreaterThan(chargedTotal);
            else expect(nets).toEqual(listed.lines.map((l) => l.net));

            // The document: lines before discount, then one allowance for all of it.
            const xml = buildInvoiceXml(model);
            const inLines = /<cac:InvoiceLine>.*?<cbc:LineExtensionAmount currencyID="SAR">([\d.]+)</g;
            const allowances = /<cac:AllowanceCharge>.*?<cbc:Amount currencyID="SAR">([\d.]+)</g;
            expect(amounts(xml, inLines)).toEqual(beforeDiscount);
            expect(amounts(xml, allowances)).toEqual(totals.allowance > 0 ? [totals.allowance] : []);
            expect(xml).not.toContain("</cbc:LineExtensionAmount><cac:AllowanceCharge>");
            expect(stated(xml, "LineExtensionAmount")).toEqual([totals.lineExtension]);
            expect(stated(xml, "AllowanceTotalAmount")).toEqual([totals.allowance]);
            expect(stated(xml, "TaxExclusiveAmount")).toEqual([totals.taxExclusive]);
            expect(stated(xml, "PayableAmount")).toEqual([chargedTotal]);
            checked += 1;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });
});

describe("riyadhDateTime", () => {
  it("is UTC+3", () => {
    expect(riyadhDateTime(new Date("2026-12-28T22:30:00Z"))).toEqual({ date: "2026-12-29", time: "01:30:00" });
  });
});

describe("validateModel", () => {
  it("accepts the three base documents", () => {
    expect(validateModel(standard())).toEqual([]);
    expect(validateModel(simplified())).toEqual([]);
    expect(validateModel(creditNote())).toEqual([]);
  });

  const withSeller = (patch: Partial<ZatcaDocumentModel["seller"]>) => standard({ seller: { ...seller, ...patch } });
  const sellerAddress = (patch: object) => withSeller({ address: { ...seller.address, ...patch } });
  const withBuyer = (patch: object) => standard({ buyer: { ...buyer, ...patch } });
  const withLine = (patch: object) => standard({ lines: [{ ...line, ...patch } as ZatcaLine] });
  const tomorrow = riyadhDateTime(new Date(Date.now() + 86_400_000)).date;

  it.each([
    ["building number", sellerAddress({ buildingNumber: "123" }), "seller.address.buildingNumber"],
    ["additional number", sellerAddress({ plotIdentification: undefined }), "seller.address.plotIdentification"],
    ["postal zone", sellerAddress({ postalZone: "1221" }), "seller.address.postalZone"],
    ["district", sellerAddress({ district: " " }), "seller.address.district"],
    ["country", sellerAddress({ countryCode: "AE" }), "seller.address.countryCode"],
    ["VAT number", withSeller({ vatNumber: "399999999900001" }), "seller.vatNumber"],
    ["CRN", withSeller({ id: { scheme: "CRN", value: "101000000" } }), "seller.id.value"],
    ["seller id scheme", withSeller({ id: { scheme: "NAT", value: "1010000000" } }), "seller.id.scheme"],
    ["seller name", withSeller({ name: "" }), "seller.name"],
    ["buyer name", withBuyer({ name: "" }), "buyer.name"],
    ["buyer VAT or id", withBuyer({ vatNumber: undefined }), "buyer.id"],
    ["buyer VAT format", withBuyer({ vatNumber: "123" }), "buyer.vatNumber"],
    ["buyer address", withBuyer({ address: undefined }), "buyer.address"],
    ["buyer region", withBuyer({ address: { ...buyer.address, region: undefined } }), "buyer.address.region"],
    ["buyer country", withBuyer({ address: { ...buyer.address, countryCode: "AE" } }), "buyer.address.countryCode"],
    ["missing buyer", standard({ buyer: undefined }), "buyer.name"],
    ["supply date", standard({ supplyDate: undefined }), "supplyDate"],
    ["reference", creditNote({ reference: undefined }), "reference"],
    ["reason", creditNote({ reference: { number: "INV-000001", issueDate: "2026-12-01", reason: "" } }), "reference.reason"],
    ["zero quantity", withLine({ quantity: 0 }), "lines.0.quantity"],
    ["seven decimals", withLine({ quantity: 1.0000001 }), "lines.0.quantity"],
    ["discount over gross", withLine({ discount: 20001 }), "lines.0.discount"],
    ["fractional halalas", withLine({ unitPrice: 10.5 }), "lines.0.unitPrice"],
    ["VAT rate", withLine({ vatRate: 5 }), "lines.0.vatRate"],
    ["short item name", withLine({ name: "AB" }), "lines.0.name"],
    ["no lines", standard({ lines: [] }), "lines"],
    ["future date", standard({ issueDate: tomorrow }), "issueDate"],
    ["impossible date", standard({ issueDate: "2026-02-30" }), "issueDate"],
    ["time", standard({ issueTime: "25:00:00" }), "issueTime"],
    ["uuid", standard({ uuid: "not-a-uuid" }), "uuid"],
    ["counter", standard({ icv: 0 }), "icv"],
    ["previous hash", standard({ previousHash: "" }), "previousHash"],
    ["control character", withLine({ name: "Bad\u0001name" }), "lines.0.name"],
    // One line computes to 23000; rounding can account for 2 halalas.
    ["charged total above the rounding bound", standard({ chargedTotal: 23003 }), "chargedTotal"],
    ["charged total below the rounding bound", standard({ chargedTotal: 22997 }), "chargedTotal"],
    ["charged total past a halala a line", standard({ lines: [line, line, line], chargedTotal: 69005 }), "chargedTotal"],
    ["original invoice dated after the note", creditNote({ reference: { number: "INV-000001", issueDate: "2026-12-02", reason: "Goods returned" } }), "reference.issueDate"],
    ["debit note without the original", creditNote({ kind: "383", reference: undefined }), "reference"],
    ["previous hash that is not a hash", standard({ previousHash: "x" }), "previousHash"],
    ["previous hash of the wrong size", standard({ previousHash: Buffer.alloc(31, 7).toString("base64") }), "previousHash"],
    ["long previous hash other than the first", standard({ previousHash: Buffer.from("ab".repeat(32)).toString("base64") }), "previousHash"],
    ["buyer additional number", withBuyer({ address: { ...buyer.address, plotIdentification: undefined } }), "buyer.address.plotIdentification"],
    ["lone surrogate", withLine({ name: "Bad\uD800name" }), "lines.0.name"],
    ["non-character", withLine({ name: "Bad\uFFFEname" }), "lines.0.name"],
    ["UUID of another version", standard({ uuid: "8e6000cf-1a98-1174-b3e7-b5d5954bc10d" }), "uuid"],
    ["700 number", withSeller({ id: { scheme: "700", value: "1010000000" } }), "seller.id.value"],
    ["national ID", withBuyer({ id: { scheme: "NAT", value: "2000000000" } }), "buyer.id.value"],
    ["Iqama number", withBuyer({ id: { scheme: "IQA", value: "1000000000" } }), "buyer.id.value"],
    ["TIN", withBuyer({ id: { scheme: "TIN", value: "1000000000" } }), "buyer.id.value"],
    ["total too large for the amount field", withLine({ quantity: 1, unitPrice: 9_999_999_999_999 }), "lines"],
    ["kind", standard({ kind: "389" as ZatcaDocumentModel["kind"] }), "kind"],
    ["profile", standard({ profile: "OTHER" as ZatcaDocumentModel["profile"] }), "profile"],
    ["payment means", standard({ paymentMeansCode: "99" as ZatcaDocumentModel["paymentMeansCode"] }), "paymentMeansCode"],
  ])("rejects a bad %s", (_label, model, field) => {
    expect(fields(model)).toContain(field);
  });

  it("caps the seller name at 360 UTF-8 bytes, so that it fits the QR", () => {
    for (const name of ["A".repeat(360), "ش".repeat(180)]) expect(validateModel(withSeller({ name }))).toEqual([]);
    for (const name of ["A".repeat(361), "ش".repeat(181)]) expect(fields(withSeller({ name }))).toEqual(["seller.name"]);
  });

  it("takes a total that fills the amount field with VAT and refuses one halala more", () => {
    expect(validateModel(withLine({ quantity: 1, unitPrice: 8_695_652_173_912 }))).toEqual([]);
    expect(fields(withLine({ quantity: 1, unitPrice: 8_695_652_173_913 }))).toEqual(["lines"]);
    expect(fields(withLine({ quantity: 999_999_999, unitPrice: 9_999_999_999_999 }))).toEqual(["lines"]);
  });

  it("accepts a charged total at the rounding bound and a later hash in the chain", () => {
    expect(validateModel(standard({ chargedTotal: 23002 }))).toEqual([]);
    expect(validateModel(standard({ chargedTotal: 22998 }))).toEqual([]);
    expect(validateModel(standard({ lines: [line, line, line], chargedTotal: 69004 }))).toEqual([]);
    expect(validateModel(standard({ previousHash: Buffer.alloc(32, 7).toString("base64") }))).toEqual([]);
  });

  it("accepts a standard buyer identified by another id instead of a VAT number", () => {
    expect(validateModel(withBuyer({ vatNumber: undefined, id: { scheme: "CRN", value: "4030000000" } }))).toEqual([]);
  });

  it("does not require a buyer or a supply date on a simplified invoice", () => {
    expect(validateModel(simplified({ buyer: { name: "Walk-in customer" } }))).toEqual([]);
  });
});

describe("buildInvoiceXml", () => {
  it("produces the canonical bytes of the standard invoice", () => {
    expect(buildInvoiceXml(standard())).toBe(
      [
        '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2">',
        "<cbc:ProfileID>reporting:1.0</cbc:ProfileID>",
        "<cbc:ID>INV-000001</cbc:ID>",
        "<cbc:UUID>8e6000cf-1a98-4174-b3e7-b5d5954bc10d</cbc:UUID>",
        "<cbc:IssueDate>2026-12-01</cbc:IssueDate>",
        "<cbc:IssueTime>13:45:00</cbc:IssueTime>",
        '<cbc:InvoiceTypeCode name="0100000">388</cbc:InvoiceTypeCode>',
        "<cbc:DocumentCurrencyCode>SAR</cbc:DocumentCurrencyCode>",
        "<cbc:TaxCurrencyCode>SAR</cbc:TaxCurrencyCode>",
        "<cac:AdditionalDocumentReference><cbc:ID>ICV</cbc:ID><cbc:UUID>1</cbc:UUID></cac:AdditionalDocumentReference>",
        `<cac:AdditionalDocumentReference><cbc:ID>PIH</cbc:ID><cac:Attachment><cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">${FIRST_PREVIOUS_HASH}</cbc:EmbeddedDocumentBinaryObject></cac:Attachment></cac:AdditionalDocumentReference>`,
        "<cac:AccountingSupplierParty><cac:Party>",
        '<cac:PartyIdentification><cbc:ID schemeID="CRN">1010000000</cbc:ID></cac:PartyIdentification>',
        "<cac:PostalAddress><cbc:StreetName>King Fahd Road</cbc:StreetName><cbc:BuildingNumber>1234</cbc:BuildingNumber><cbc:PlotIdentification>5678</cbc:PlotIdentification><cbc:CitySubdivisionName>Al Olaya</cbc:CitySubdivisionName><cbc:CityName>Riyadh</cbc:CityName><cbc:PostalZone>12213</cbc:PostalZone><cac:Country><cbc:IdentificationCode>SA</cbc:IdentificationCode></cac:Country></cac:PostalAddress>",
        "<cac:PartyTaxScheme><cbc:CompanyID>399999999900003</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>",
        "<cac:PartyLegalEntity><cbc:RegistrationName>Example Seller Trading Company</cbc:RegistrationName></cac:PartyLegalEntity>",
        "</cac:Party></cac:AccountingSupplierParty>",
        "<cac:AccountingCustomerParty><cac:Party>",
        "<cac:PostalAddress><cbc:StreetName>Prince Sultan Street</cbc:StreetName><cbc:BuildingNumber>3456</cbc:BuildingNumber><cbc:PlotIdentification>7890</cbc:PlotIdentification><cbc:CitySubdivisionName>Al Rawdah</cbc:CitySubdivisionName><cbc:CityName>Jeddah</cbc:CityName><cbc:PostalZone>23435</cbc:PostalZone><cbc:CountrySubentity>Makkah</cbc:CountrySubentity><cac:Country><cbc:IdentificationCode>SA</cbc:IdentificationCode></cac:Country></cac:PostalAddress>",
        "<cac:PartyTaxScheme><cbc:CompanyID>399999999800003</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>",
        "<cac:PartyLegalEntity><cbc:RegistrationName>Example Buyer Company</cbc:RegistrationName></cac:PartyLegalEntity>",
        "</cac:Party></cac:AccountingCustomerParty>",
        "<cac:Delivery><cbc:ActualDeliveryDate>2026-12-01</cbc:ActualDeliveryDate></cac:Delivery>",
        "<cac:PaymentMeans><cbc:PaymentMeansCode>30</cbc:PaymentMeansCode></cac:PaymentMeans>",
        '<cac:TaxTotal><cbc:TaxAmount currencyID="SAR">30.00</cbc:TaxAmount></cac:TaxTotal>',
        '<cac:TaxTotal><cbc:TaxAmount currencyID="SAR">30.00</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxableAmount currencyID="SAR">200.00</cbc:TaxableAmount><cbc:TaxAmount currencyID="SAR">30.00</cbc:TaxAmount><cac:TaxCategory><cbc:ID schemeAgencyID="6" schemeID="UN/ECE 5305">S</cbc:ID><cbc:Percent>15.00</cbc:Percent><cac:TaxScheme><cbc:ID schemeAgencyID="6" schemeID="UN/ECE 5153">VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal>',
        '<cac:LegalMonetaryTotal><cbc:LineExtensionAmount currencyID="SAR">200.00</cbc:LineExtensionAmount><cbc:TaxExclusiveAmount currencyID="SAR">200.00</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="SAR">230.00</cbc:TaxInclusiveAmount><cbc:AllowanceTotalAmount currencyID="SAR">0.00</cbc:AllowanceTotalAmount><cbc:PrepaidAmount currencyID="SAR">0.00</cbc:PrepaidAmount><cbc:PayableAmount currencyID="SAR">230.00</cbc:PayableAmount></cac:LegalMonetaryTotal>',
        '<cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="PCE">2.000000</cbc:InvoicedQuantity><cbc:LineExtensionAmount currencyID="SAR">200.00</cbc:LineExtensionAmount><cac:TaxTotal><cbc:TaxAmount currencyID="SAR">30.00</cbc:TaxAmount><cbc:RoundingAmount currencyID="SAR">230.00</cbc:RoundingAmount></cac:TaxTotal><cac:Item><cbc:Name>Example product</cbc:Name><cac:ClassifiedTaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>15.00</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:ClassifiedTaxCategory></cac:Item><cac:Price><cbc:PriceAmount currencyID="SAR">100.00</cbc:PriceAmount></cac:Price></cac:InvoiceLine>',
        "</Invoice>",
      ].join(""),
    );
  });

  const head = [
    "cbc:ProfileID",
    "cbc:ID",
    "cbc:UUID",
    "cbc:IssueDate",
    "cbc:IssueTime",
    "cbc:InvoiceTypeCode",
  ];
  const currencies = ["cbc:DocumentCurrencyCode", "cbc:TaxCurrencyCode"];
  const chain = ["cac:AdditionalDocumentReference", "cac:AdditionalDocumentReference"];
  const parties = ["cac:AccountingSupplierParty", "cac:AccountingCustomerParty"];
  const tail = ["cac:TaxTotal", "cac:TaxTotal", "cac:LegalMonetaryTotal", "cac:InvoiceLine"];

  it.each([
    ["standard 388", standard(), [...head, ...currencies, ...chain, ...parties, "cac:Delivery", "cac:PaymentMeans", ...tail]],
    ["simplified 388", simplified(), [...head, ...currencies, ...chain, ...parties, "cac:PaymentMeans", ...tail]],
    [
      "credit note 381",
      creditNote({ note: "Partial return", supplyDate: "2026-12-01" }),
      [
        ...head,
        "cbc:Note",
        ...currencies,
        "cac:OrderReference",
        "cac:BillingReference",
        ...chain,
        ...parties,
        "cac:Delivery",
        "cac:PaymentMeans",
        ...tail,
      ],
    ],
    [
      "discounted 388",
      standard({ lines: [{ ...line, discount: 500 }] }),
      [...head, ...currencies, ...chain, ...parties, "cac:Delivery", "cac:PaymentMeans", "cac:AllowanceCharge", ...tail],
    ],
  ])("orders the elements of a %s as the XSD requires", (_label, model, expected) => {
    const xml = buildInvoiceXml(model);
    expect(rootChildren(xml)).toEqual(expected);
    expect(xml).not.toMatch(/\n|\r|\/>|<\?xml|UBLExtensions|cac:Signature|>QR</);
    expect(xml.split(SIGNATURE_INSERT_BEFORE)).toHaveLength(2);
  });

  it("marks the profile and third-party flags in the transaction code", () => {
    expect(buildInvoiceXml(simplified())).toContain('name="0200000">388<');
    expect(buildInvoiceXml(standard({ thirdParty: true }))).toContain('name="0110000">388<');
    expect(buildInvoiceXml(simplified())).toContain(
      "<cac:AccountingCustomerParty><cac:Party></cac:Party></cac:AccountingCustomerParty>",
    );
  });

  it("carries the original invoice and the reason on a credit note", () => {
    const xml = buildInvoiceXml(creditNote());
    expect(xml).toContain(
      "<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>INV-000001</cbc:ID><cbc:IssueDate>2026-12-01</cbc:IssueDate></cac:InvoiceDocumentReference></cac:BillingReference>",
    );
    expect(xml).toContain("<cbc:InstructionNote>Goods returned</cbc:InstructionNote>");
  });

  it("writes a rounding difference before the payable amount", () => {
    const xml = buildInvoiceXml(standard({ lines: [{ ...line, discount: 500 }], chargedTotal: 22426 }));
    expect(xml).toContain(
      '<cbc:PayableRoundingAmount currencyID="SAR">0.01</cbc:PayableRoundingAmount><cbc:PayableAmount currencyID="SAR">224.26</cbc:PayableAmount>',
    );
  });

  it("states every discount once, as a document allowance, and none on the lines", () => {
    const lines = [{ ...line, quantity: 3, unitPrice: 1000, discount: 500 }, { ...line, discount: 500 }, line];
    const xml = buildInvoiceXml(standard({ lines }));
    expect(xml).toContain(
      '</cac:PaymentMeans><cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator><cbc:AllowanceChargeReason>discount</cbc:AllowanceChargeReason><cbc:Amount currencyID="SAR">10.00</cbc:Amount><cac:TaxCategory><cbc:ID schemeAgencyID="6" schemeID="UN/ECE 5305">S</cbc:ID><cbc:Percent>15.00</cbc:Percent><cac:TaxScheme><cbc:ID schemeAgencyID="6" schemeID="UN/ECE 5153">VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:AllowanceCharge><cac:TaxTotal>',
    );
    expect(xml.split("<cac:AllowanceCharge>")).toHaveLength(2);
    expect(xml).toContain('<cbc:TaxableAmount currencyID="SAR">420.00</cbc:TaxableAmount><cbc:TaxAmount currencyID="SAR">63.00</cbc:TaxAmount>');
    expect(xml).toContain(
      '<cac:LegalMonetaryTotal><cbc:LineExtensionAmount currencyID="SAR">430.00</cbc:LineExtensionAmount><cbc:TaxExclusiveAmount currencyID="SAR">420.00</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="SAR">483.00</cbc:TaxInclusiveAmount><cbc:AllowanceTotalAmount currencyID="SAR">10.00</cbc:AllowanceTotalAmount>',
    );
    expect(xml).toContain(
      '<cbc:LineExtensionAmount currencyID="SAR">30.00</cbc:LineExtensionAmount><cac:TaxTotal><cbc:TaxAmount currencyID="SAR">4.50</cbc:TaxAmount><cbc:RoundingAmount currencyID="SAR">34.50</cbc:RoundingAmount></cac:TaxTotal>',
    );
    expect(xml).toContain('<cac:Price><cbc:PriceAmount currencyID="SAR">10.00</cbc:PriceAmount></cac:Price>');
    expect(xml).not.toContain("BaseQuantity");
  });

  it("builds a debit note with the original invoice and the reason", () => {
    const xml = buildInvoiceXml(creditNote({ kind: "383", number: "DBN-000003" }));
    expect(xml).toContain('<cbc:InvoiceTypeCode name="0100000">383</cbc:InvoiceTypeCode>');
    expect(xml).toContain("<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>INV-000001</cbc:ID>");
    expect(xml).toContain("<cbc:InstructionNote>Goods returned</cbc:InstructionNote>");
  });

  it("identifies a buyer with no VAT number by the other id", () => {
    const xml = buildInvoiceXml(
      standard({ buyer: { ...buyer, vatNumber: undefined, id: { scheme: "CRN", value: "4030000000" } } }),
    );
    expect(xml).toContain(
      '<cac:AccountingCustomerParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="CRN">4030000000</cbc:ID></cac:PartyIdentification><cac:PostalAddress>',
    );
  });

  it("puts the second street line right after the first", () => {
    const xml = buildInvoiceXml(standard({ seller: { ...seller, address: { ...seller.address, additionalStreet: "Unit 2" } } }));
    expect(xml).toContain(
      "<cbc:StreetName>King Fahd Road</cbc:StreetName><cbc:AdditionalStreetName>Unit 2</cbc:AdditionalStreetName><cbc:BuildingNumber>1234</cbc:BuildingNumber>",
    );
  });

  it("escapes text as canonical XML does, and keeps one-line fields on one line", () => {
    const xml = buildInvoiceXml(standard({ seller: { ...seller, name: 'A & B <Co> "x"' }, note: "one\r\ntwo\tthree" }));
    expect(xml).toContain('<cbc:RegistrationName>A &amp; B &lt;Co&gt; "x"</cbc:RegistrationName>');
    expect(xml).toContain("<cbc:Note>one two three</cbc:Note>");
  });

  it("refuses an invalid model, naming the fields", () => {
    expect(() => buildInvoiceXml(standard({ supplyDate: undefined }))).toThrow(/supplyDate/);
  });
});

describe("serialize", () => {
  it("writes canonical XML: paired empty tags, namespaces first, attributes sorted and escaped", () => {
    expect(serialize(el("a", [el("b", [])], { z: '<"\t\n\r&>', "xmlns:p": "u", a: "1", xmlns: "d" }))).toBe(
      '<a xmlns="d" xmlns:p="u" a="1" z="&lt;&quot;&#x9;&#xA;&#xD;&amp;>"><b></b></a>',
    );
    expect(serialize(el("t", "a>b\r\n\"c\""))).toBe('<t>a&gt;b&#xD;\n"c"</t>');
  });
});
