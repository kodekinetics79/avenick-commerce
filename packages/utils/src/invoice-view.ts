/**
 * What a printed invoice or credit note shows. getInvoiceView in
 * @avenick/database builds it and InvoiceSheet in @avenick/ui draws it, so it
 * lives here, below both. Types only. Amounts are two-decimal strings and dates
 * are Asia/Riyadh wall time, yyyy-MM-dd.
 */
export type InvoiceViewStatus = "DRAFT" | "PENDING" | "SUBMITTING" | "REPORTED" | "CLEARED" | "REJECTED";

export type InvoiceViewAddress = {
  street: string | null;
  additionalStreet: string | null;
  buildingNumber: string | null;
  plotIdentification: string | null;
  district: string | null;
  city: string | null;
  postalZone: string | null;
  region: string | null;
  countryCode: string | null;
};

export type InvoiceViewParty = {
  nameEn: string | null;
  nameAr: string | null;
  vatNumber: string | null;
  id: { scheme: string; value: string } | null;
  /** As the document holds it: the supplier's is in Arabic. */
  address: InvoiceViewAddress | null;
  /** The supplier's English wording of the same address. */
  addressEn: InvoiceViewAddress | null;
};

export type InvoiceViewLine = {
  nameEn: string | null;
  nameAr: string | null;
  sku: string | null;
  quantity: number;
  unitPrice: string;
  discount: string;
  taxable: string;
  /** Percent. */
  vatRate: string;
  vatAmount: string;
  total: string;
};

export type InvoiceViewTotals = {
  beforeDiscount: string;
  discount: string;
  taxable: string;
  vat: string;
  /** What is payable, VAT included. */
  total: string;
  rounding: string;
};

export type InvoiceView = {
  id: string;
  /** Null until something is signed. */
  documentId: string | null;
  kind: "INVOICE" | "CREDIT_NOTE";
  profile: "STANDARD" | "SIMPLIFIED";
  status: InvoiceViewStatus;
  /** A note set aside with a refused invoice. It is REJECTED here but was never sent. */
  voided?: boolean;
  /** Issued: nothing on it can change. */
  locked: boolean;
  /** Signed by a unit outside production, so it is not a tax invoice. */
  isTest: boolean;
  environment: "SANDBOX" | "SIMULATION" | "PRODUCTION" | null;
  number: string | null;
  uuid: string | null;
  orderId?: string;
  orderNumber: string;
  issueDate: string | null;
  issueTime: string | null;
  supplyDate: string | null;
  currency: string;
  /** ZATCA's payment means code. */
  paymentMeans: "10" | "30" | "42" | "48" | "1" | null;
  purchaseOrderRef: string | null;
  notes: string | null;
  paymentTerms: string | null;
  bankDetails: string | null;
  footerNote: string | null;
  seller: InvoiceViewParty;
  buyer: InvoiceViewParty | null;
  /** The platform issued it in the supplier's name. */
  thirdParty: boolean;
  /** The invoice a credit note corrects. */
  reference: { number: string; issueDate: string; reason: string } | null;
  lines: InvoiceViewLine[];
  totals: InvoiceViewTotals;
  /** The QR text; null on anything not signed. */
  qr: string | null;
};
