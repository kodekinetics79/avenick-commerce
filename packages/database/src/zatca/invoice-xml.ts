/**
 * The unsigned UBL 2.1 invoice, in canonical form. Signing inserts
 * ext:UBLExtensions, the QR reference and cac:Signature afterwards; nothing
 * here may add whitespace, because these bytes are what gets hashed.
 *
 * Element order is fixed by the UBL schema.
 */
import { formatAmount, type Halalas } from "./money";
import {
  VAT_RATE,
  computeTotals,
  validateModel,
  type ZatcaAddress,
  type ZatcaDocumentModel,
  type ZatcaLine,
  type ZatcaParty,
  type ZatcaTotals,
} from "./model";
import { el, serialize, type XmlNode } from "./xml";

/** Where the QR reference and cac:Signature go. It occurs once: text is escaped. */
export const SIGNATURE_INSERT_BEFORE = "<cac:AccountingSupplierParty>";

const UBL = "urn:oasis:names:specification:ubl:schema:xsd";
const NAMESPACES = {
  xmlns: `${UBL}:Invoice-2`,
  "xmlns:cac": `${UBL}:CommonAggregateComponents-2`,
  "xmlns:cbc": `${UBL}:CommonBasicComponents-2`,
  "xmlns:ext": `${UBL}:CommonExtensionComponents-2`,
};

/** Free text kept on one line: the document is compact. */
const text = (name: string, value: string): XmlNode => el(name, value.replace(/[\t\n\r]+/g, " "));
const optional = (name: string, value: string | undefined): XmlNode[] => (value ? [text(name, value)] : []);
const amount = (name: string, value: Halalas): XmlNode => el(name, formatAmount(value), { currencyID: "SAR" });
const percent = el("cbc:Percent", `${VAT_RATE}.00`);
const vatScheme = (attributes?: Record<string, string>): XmlNode =>
  el("cac:TaxScheme", [el("cbc:ID", "VAT", attributes)]);

function address(value: ZatcaAddress): XmlNode {
  return el("cac:PostalAddress", [
    text("cbc:StreetName", value.street),
    ...optional("cbc:AdditionalStreetName", value.additionalStreet),
    el("cbc:BuildingNumber", value.buildingNumber),
    ...optional("cbc:PlotIdentification", value.plotIdentification),
    text("cbc:CitySubdivisionName", value.district),
    text("cbc:CityName", value.city),
    el("cbc:PostalZone", value.postalZone),
    ...optional("cbc:CountrySubentity", value.region),
    el("cac:Country", [el("cbc:IdentificationCode", value.countryCode)]),
  ]);
}

/** A simplified invoice may have no buyer at all; the element itself stays. */
function party(wrapper: string, value: ZatcaParty | undefined): XmlNode {
  const children: XmlNode[] = [];
  if (value?.id) {
    children.push(el("cac:PartyIdentification", [el("cbc:ID", value.id.value, { schemeID: value.id.scheme })]));
  }
  if (value?.address) children.push(address(value.address));
  if (value?.vatNumber) {
    children.push(el("cac:PartyTaxScheme", [el("cbc:CompanyID", value.vatNumber), vatScheme()]));
  }
  if (value?.name) children.push(el("cac:PartyLegalEntity", [text("cbc:RegistrationName", value.name)]));
  return el(wrapper, [el("cac:Party", children)]);
}

function taxTotals(totals: ZatcaTotals): XmlNode[] {
  const tax = amount("cbc:TaxAmount", totals.tax);
  const category = el("cac:TaxCategory", [
    el("cbc:ID", "S", { schemeID: "UN/ECE 5305", schemeAgencyID: "6" }),
    percent,
    vatScheme({ schemeID: "UN/ECE 5153", schemeAgencyID: "6" }),
  ]);
  return [
    // The first is the VAT total in SAR (the accounting currency), the second the breakdown.
    el("cac:TaxTotal", [tax]),
    el("cac:TaxTotal", [
      tax,
      el("cac:TaxSubtotal", [amount("cbc:TaxableAmount", totals.taxExclusive), tax, category]),
    ]),
  ];
}

function monetaryTotal(totals: ZatcaTotals): XmlNode {
  return el("cac:LegalMonetaryTotal", [
    amount("cbc:LineExtensionAmount", totals.lineExtension),
    amount("cbc:TaxExclusiveAmount", totals.taxExclusive),
    amount("cbc:TaxInclusiveAmount", totals.taxInclusive),
    amount("cbc:AllowanceTotalAmount", 0),
    amount("cbc:PrepaidAmount", 0),
    ...(totals.rounding === 0 ? [] : [amount("cbc:PayableRoundingAmount", totals.rounding)]),
    amount("cbc:PayableAmount", totals.payable),
  ]);
}

/**
 * A discount is normally an allowance on the line. ZATCA's KSA rules take the
 * length of all line allowance amounts at once and crash on the second, so when
 * two or more lines are discounted each states it on the price: the net price of
 * the whole quantity, and what was taken off. No BaseAmount, which those rules
 * accept only together with a percentage.
 */
function invoiceLine(
  line: ZatcaLine,
  computed: ZatcaTotals["lines"][number],
  index: number,
  discountOnPrice: boolean,
): XmlNode {
  const quantity = (name: string): XmlNode => el(name, line.quantity.toFixed(6), { unitCode: "PCE" });
  const allowance = (reason: XmlNode[]): XmlNode =>
    el("cac:AllowanceCharge", [
      el("cbc:ChargeIndicator", "false"),
      ...reason,
      amount("cbc:Amount", computed.discount),
    ]);
  const onLine = computed.discount > 0 && !discountOnPrice;
  const onPrice = computed.discount > 0 && discountOnPrice;
  return el("cac:InvoiceLine", [
    el("cbc:ID", String(index + 1)),
    quantity("cbc:InvoicedQuantity"),
    amount("cbc:LineExtensionAmount", computed.net),
    ...(onLine ? [allowance([el("cbc:AllowanceChargeReason", "discount")])] : []),
    el("cac:TaxTotal", [amount("cbc:TaxAmount", computed.tax), amount("cbc:RoundingAmount", computed.gross)]),
    el("cac:Item", [
      text("cbc:Name", line.name),
      el("cac:ClassifiedTaxCategory", [el("cbc:ID", "S"), percent, vatScheme()]),
    ]),
    el(
      "cac:Price",
      onPrice
        ? [amount("cbc:PriceAmount", computed.net), quantity("cbc:BaseQuantity"), allowance([])]
        : [amount("cbc:PriceAmount", line.unitPrice)],
    ),
  ]);
}

/** Canonical form: no XML declaration, no UBLExtensions, no cac:Signature, no QR reference. */
export function buildInvoiceXml(model: ZatcaDocumentModel): string {
  const issues = validateModel(model);
  if (issues.length > 0) {
    throw new Error(`Invalid tax document: ${issues.map((i) => `${i.field}: ${i.message}`).join("; ")}`);
  }
  const totals = computeTotals(model);
  const discountOnPrice = totals.lines.filter((line) => line.discount > 0).length > 1;
  const note = model.kind !== "388";
  const typeName = `${model.profile === "STANDARD" ? "01" : "02"}${model.thirdParty ? "1" : "0"}0000`;
  const reference = note ? model.reference : undefined;

  return serialize(
    el(
      "Invoice",
      [
        el("cbc:ProfileID", "reporting:1.0"),
        text("cbc:ID", model.number),
        el("cbc:UUID", model.uuid),
        el("cbc:IssueDate", model.issueDate),
        el("cbc:IssueTime", model.issueTime),
        el("cbc:InvoiceTypeCode", model.kind, { name: typeName }),
        ...optional("cbc:Note", model.note),
        el("cbc:DocumentCurrencyCode", "SAR"),
        el("cbc:TaxCurrencyCode", "SAR"),
        ...(model.orderReference ? [el("cac:OrderReference", [text("cbc:ID", model.orderReference)])] : []),
        ...(reference
          ? [
              el("cac:BillingReference", [
                el("cac:InvoiceDocumentReference", [
                  text("cbc:ID", reference.number),
                  el("cbc:IssueDate", reference.issueDate),
                ]),
              ]),
            ]
          : []),
        el("cac:AdditionalDocumentReference", [el("cbc:ID", "ICV"), el("cbc:UUID", String(model.icv))]),
        el("cac:AdditionalDocumentReference", [
          el("cbc:ID", "PIH"),
          el("cac:Attachment", [
            el("cbc:EmbeddedDocumentBinaryObject", model.previousHash, { mimeCode: "text/plain" }),
          ]),
        ]),
        party("cac:AccountingSupplierParty", model.seller),
        party("cac:AccountingCustomerParty", model.buyer),
        ...(model.supplyDate ? [el("cac:Delivery", [el("cbc:ActualDeliveryDate", model.supplyDate)])] : []),
        el("cac:PaymentMeans", [
          el("cbc:PaymentMeansCode", model.paymentMeansCode),
          ...optional("cbc:InstructionNote", reference?.reason),
        ]),
        ...taxTotals(totals),
        monetaryTotal(totals),
        ...model.lines.map((line, index) => invoiceLine(line, totals.lines[index]!, index, discountOnPrice)),
      ],
      NAMESPACES,
    ),
  );
}
