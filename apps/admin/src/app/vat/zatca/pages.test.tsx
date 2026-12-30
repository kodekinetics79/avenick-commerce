import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withZatcaMessages } from "@avenick/utils/zatca-messages";
import enOwn from "../../../../messages/en.json";
import arOwn from "../../../../messages/ar.json";
import shared from "../../../../../../packages/utils/src/zatca-messages/en.json";

const mocks = vi.hoisted(() => ({
  locale: "en",
  admin: vi.fn(),
  getTaxProfile: vi.fn(),
  getOnboardingState: vi.fn(),
  listZatcaDocuments: vi.fn(),
  countUnsentSimplified: vi.fn(),
  listOrdersAwaitingInvoice: vi.fn(),
  listSellerTaxProfiles: vi.fn(),
  listPlatformInvoices: vi.fn(),
  getInvoiceView: vi.fn(),
  getInvoiceDetail: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireAdminSession: mocks.admin, getCurrentAdmin: vi.fn() }));
vi.mock("@/components/layout/admin-layout", () => ({ AdminLayout: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@avenick/database", async () => {
  const actual = await vi.importActual<typeof import("@avenick/database")>("@avenick/database");
  const { locale: _locale, admin: _admin, ...services } = mocks;
  return { ...actual, ...services, testIssuingAllowed: () => false };
});

/** The portal's words with the shared invoicing ones, as i18n/request.ts serves them. */
const served = (own: typeof enOwn, locale: string) => ({
  ...own,
  adminZatca: withZatcaMessages(own.adminZatca, locale) as unknown as typeof own.adminZatca & typeof shared,
});
const messages = { en: served(enOwn, "en"), ar: served(arOwn as typeof enOwn, "ar") };
const errors: string[] = [];

vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  return {
    getLocale: async () => mocks.locale,
    getTranslations: async (namespace: "adminZatca") =>
      createTranslator({
        locale: mocks.locale,
        messages: messages[mocks.locale as "en" | "ar"],
        namespace,
        onError: (error) => void errors.push(error.message),
      }),
  };
});

import { ZatcaError } from "@avenick/database";
import PlatformPage from "./page";
import DocumentsPage from "./documents/page";
import SellersPage from "./sellers/page";
import InvoicesPage from "./invoices/page";
import InvoicePage from "./invoices/[id]/page";
import PrintPage from "./invoices/[id]/print/page";

const NOW = new Date("2026-12-10T12:00:00Z");
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);

const render = async (page: Promise<React.ReactNode> | React.ReactNode) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={mocks.locale}
      messages={messages[mocks.locale as "en" | "ar"]}
      timeZone="UTC"
      onError={(error) => void errors.push(error.message)}
    >
      {await page}
    </NextIntlClientProvider>,
  );
const search = (query: Record<string, string> = {}) => ({ searchParams: Promise.resolve(query) });
const invoiceParams = { params: Promise.resolve({ id: "inv-1" }) };

const doc = (over: Record<string, unknown>) => ({
  id: "doc-1", supplierKey: "seller-1", number: "SIM-000001", typeCode: "388", profile: "SIMPLIFIED", status: "PENDING",
  isTest: false, issuedAt: hoursAgo(1), attempts: 1, nextAttemptAt: null, httpStatus: null, totalAmount: "115.00",
  taxInvoiceId: "inv-1", voided: false, errors: [], orderNumber: "ORD-1",
  supplier: { nameEn: "Example Supplier", nameAr: "مورد تجريبي" }, onBehalfOf: [], ...over,
});
const profile = {
  supplierKey: "seller-1", vatStatus: "REGISTERED", residency: "KSA", vatNumber: "399999999900003",
  thirdPartyAcceptedAt: null, verifiedAt: null, updatedAt: new Date("2026-12-01T10:00:00.000Z"),
};
const party = { nameEn: "Example Buyer", nameAr: null, vatNumber: null, id: null, address: null, addressEn: null };
const view = {
  id: "inv-1", documentId: null, kind: "INVOICE", profile: "STANDARD", status: "DRAFT", locked: false, isTest: false,
  environment: null, number: null, uuid: null, orderNumber: "ORD-1", issueDate: null, issueTime: null, supplyDate: null,
  currency: "SAR", paymentMeans: "30", purchaseOrderRef: null, notes: null, paymentTerms: null, bankDetails: null,
  footerNote: null, seller: { ...party, nameEn: "Example Platform" }, buyer: party, thirdParty: false, reference: null,
  lines: [], totals: { beforeDiscount: "25.00", discount: "0.00", taxable: "25.00", vat: "3.75", total: "28.75", rounding: "0.00" },
};
const detail = {
  orderId: "order-1", orderNumber: "ORD-1", locked: false, legacy: false, holdReason: null, cancelled: false,
  correctionPending: false, draft: { supplyDate: null, purchaseOrderRef: null, paymentTerms: null, notes: null, buyerDetails: null },
  documents: [], refundOwed: false, cancellationOwed: false, canCreditByHand: false, remaining: null,
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.stubGlobal("React", React);
  vi.clearAllMocks();
  errors.length = 0;
  mocks.locale = "en";
  mocks.admin.mockResolvedValue({ userId: "admin-1", role: "ADMIN" });
  mocks.getTaxProfile.mockResolvedValue(null);
  mocks.getOnboardingState.mockResolvedValue({ status: "PROFILE_COMPLETE", profileIssues: [], unit: null, checks: [], renewal: null });
  mocks.listZatcaDocuments.mockResolvedValue({ rows: [], total: 0 });
  mocks.listOrdersAwaitingInvoice.mockResolvedValue({ rows: [], total: 0 });
  mocks.countUnsentSimplified.mockResolvedValue({ over2: 0, over12: 0, over20: 0, over24: 0 });
  mocks.listSellerTaxProfiles.mockResolvedValue({ rows: [], total: 0 });
  mocks.listPlatformInvoices.mockResolvedValue({ rows: [], total: 0 });
  mocks.getInvoiceView.mockResolvedValue(view);
  mocks.getInvoiceDetail.mockResolvedValue(detail);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("who may see the e-invoicing screens", () => {
  it.each([
    ["platform", () => PlatformPage()],
    ["queue", () => DocumentsPage(search())],
    ["sellers", () => SellersPage(search())],
    ["invoices", () => InvoicesPage(search())],
    ["invoice", () => InvoicePage(invoiceParams)],
    ["print", () => PrintPage({ ...invoiceParams, ...search() })],
  ])("the %s page checks the administrator before reading anything", async (_name, page) => {
    mocks.admin.mockRejectedValue(new Error("redirect:/login"));
    await expect(page()).rejects.toThrow("redirect:/login");
    for (const read of Object.values(mocks).slice(2)) expect(read).not.toHaveBeenCalled();
  });
});

describe("the platform's profile and unit", () => {
  it.each(["en", "ar"])("shows the platform's own supplier in %s, with the code field and no seller's agreement", async (locale) => {
    mocks.locale = locale;
    const html = await render(PlatformPage());
    expect(mocks.getTaxProfile).toHaveBeenCalledWith("PLATFORM");
    expect(mocks.getOnboardingState.mock.calls.map((call) => call[0])).toEqual(["PLATFORM", "PLATFORM", "PLATFORM"]);
    expect(html.match(/name="otp"/g)).toHaveLength(3);
    expect(html).not.toContain('name="thirdPartyAccepted"');
    expect(html).toContain(messages[locale as "en" | "ar"].adminZatca.platform.title);
    // Nobody checks the platform's own profile, so the page says nothing about a check.
    expect(html).not.toContain(locale === "en" ? "Not yet checked" : "لم يتم التحقق");
    expect(errors).toEqual([]);
  });
});

describe("the submission queue", () => {
  it.each(["en", "ar"])("lists in %s the paid orders that no invoice has been drafted for", async (locale) => {
    mocks.locale = locale;
    expect(await render(DocumentsPage(search()))).not.toContain("ORD-77");
    mocks.listOrdersAwaitingInvoice.mockResolvedValue({
      rows: [{ orderId: "o1", orderNumber: "ORD-77", lastTriedAt: hoursAgo(2) }],
      total: 3,
    });
    const html = await render(DocumentsPage(search()));
    expect(html).toContain("ORD-77");
    expect(html).toContain('href="/orders/o1"');
    expect(mocks.listOrdersAwaitingInvoice).toHaveBeenCalledWith(50);
    expect(errors).toEqual([]);
  });

  it("names each supplier and flags simplified documents unsent for 2, 12, 20 and 24 hours", async () => {
    mocks.countUnsentSimplified.mockResolvedValue({ over2: 4, over12: 3, over20: 2, over24: 1 });
    mocks.listZatcaDocuments.mockResolvedValue({
      rows: [1, 3, 13, 21, 25].map((hours) => doc({ id: `d${hours}`, issuedAt: hoursAgo(hours) })),
      total: 5,
    });
    const html = await render(DocumentsPage(search()));
    expect(mocks.listZatcaDocuments).toHaveBeenCalledWith({ view: "open", page: 1, limit: 25 });
    expect(html).toContain("Example Supplier");
    for (const flag of ["over2", "over12", "over20", "over24"] as const) {
      expect(html.split(`>${messages.en.adminZatca.documents[flag]}<`), flag).toHaveLength(2);
    }
    expect(html).toContain("4 past 2 hours");
    expect(errors).toEqual([]);
  });

  it("does not put a deadline on test, standard, accepted or refused documents", async () => {
    const old = { issuedAt: hoursAgo(30) };
    mocks.listZatcaDocuments.mockResolvedValue({
      rows: [
        doc({ ...old, id: "test", isTest: true }),
        doc({ ...old, id: "standard", profile: "STANDARD" }),
        doc({ ...old, id: "accepted", profile: "STANDARD", status: "REPORTED" }),
        doc({ ...old, id: "refused", status: "REJECTED", errors: [{ code: "BR-1", message: "Refused for a reason" }] }),
      ],
      total: 4,
    });
    const html = await render(DocumentsPage(search({ view: "all" })));
    expect(mocks.listZatcaDocuments).toHaveBeenCalledWith({ view: "all", page: 1, limit: 25 });
    expect(html).not.toContain(messages.en.adminZatca.documents.over24);
    expect(html).toContain(`>${messages.en.adminZatca.list.test}<`);
    expect(html).toContain("Refused for a reason");
    // Only what is still waiting can be sent: two of the four.
    expect(html.match(/name="documentId"/g)).toHaveLength(2);
  });

  it("shows a document set aside with a refused invoice as voided, not as a refusal", async () => {
    mocks.listZatcaDocuments.mockResolvedValue({ rows: [doc({ status: "REJECTED", voided: true })], total: 1 });
    const html = await render(DocumentsPage(search()));
    expect(html).toContain(`>${messages.en.adminZatca.invoice.voided}<`);
    expect(html).not.toContain(`>${messages.en.adminZatca.invoice.statuses.REJECTED}<`);
    expect(html).not.toContain('name="documentId"');
  });

  it("opens only the platform's own invoices, and says whose sale the platform supplied", async () => {
    mocks.listZatcaDocuments.mockResolvedValue({
      rows: [
        doc({ id: "a", taxInvoiceId: "seller-invoice" }),
        doc({ id: "b", supplierKey: "PLATFORM", taxInvoiceId: "platform-invoice", supplier: { nameEn: "Example Platform", nameAr: null }, onBehalfOf: [{ businessNameEn: "Other Seller", businessNameAr: null }, { businessNameEn: "Second Seller", businessNameAr: null }] }),
      ],
      total: 2,
    });
    const html = await render(DocumentsPage(search()));
    expect(html).toContain('href="/vat/zatca/invoices/platform-invoice"');
    expect(html).not.toContain("/vat/zatca/invoices/seller-invoice");
    expect(html).toContain("Sale of Other Seller and Second Seller");
  });
});

describe("seller tax profiles", () => {
  it("offers the check for a profile not yet checked and complete", async () => {
    mocks.listSellerTaxProfiles.mockResolvedValue({
      rows: [
        { profile, seller: { businessNameEn: "Unchecked Seller", businessNameAr: null }, issues: [] },
        { profile: { ...profile, supplierKey: "seller-2", verifiedAt: hoursAgo(1) }, seller: { businessNameEn: "Checked Seller", businessNameAr: null }, issues: [] },
        { profile: { ...profile, supplierKey: "seller-3" }, seller: { businessNameEn: "Partial Seller", businessNameAr: null }, issues: [{ field: "legalNameAr", message: "Required" }] },
      ],
      total: 3,
    });
    const html = await render(SellersPage(search()));
    expect(html).toContain("Unchecked Seller");
    expect(html.match(/name="supplierKey" value="[^"]+"/g)).toEqual(['name="supplierKey" value="seller-1"']);
    expect(html).toContain('name="updatedAt" value="2026-12-01T10:00:00.000Z"');
    expect(errors).toEqual([]);
  });
});

describe("platform invoices", () => {
  const row = (over: Record<string, unknown>) => ({
    id: "inv-1", invoiceNo: null, issuedAt: null, holdReason: null, invoiceType: "SIMPLIFIED", submissionStatus: "DRAFT",
    totalAmount: 28.75, currency: "SAR", supplierKey: "PLATFORM", onBehalfOf: [],
    order: { id: "o1", orderNumber: "ORD-1", user: { firstName: "A", lastName: "Buyer" }, company: null }, ...over,
  });

  it.each(["en", "ar"])("lists them in %s, each opening on the platform's screen", async (locale) => {
    mocks.locale = locale;
    mocks.listPlatformInvoices.mockResolvedValue({
      rows: [
        row({ holdReason: "The platform tax profile is incomplete" }),
        row({ id: "inv-2", supplierKey: "PLATFORM:seller-9", invoiceNo: "INV-000002", submissionStatus: "REPORTED", onBehalfOf: [{ businessNameEn: "Deemed Seller", businessNameAr: "بائع مفترض" }] }),
      ],
      total: 2,
    });
    const html = await render(InvoicesPage(search()));
    expect(html).toContain('href="/vat/zatca/invoices/inv-1"');
    expect(html).toContain('href="/vat/zatca/invoices/inv-2"');
    expect(html).toContain(locale === "ar" ? "بائع مفترض" : "Deemed Seller");
    expect(html).toContain(messages[locale as "en" | "ar"].adminZatca.invoices.held);
    // A monospaced face pulls Arabic words apart, so it is kept for invoice numbers.
    expect(html).not.toMatch(new RegExp(`u-mono[^>]*>${messages[locale as "en" | "ar"].adminZatca.invoices.draft}<`));
    expect(html).toMatch(/u-mono[^>]*>INV-000002</);
    expect(errors).toEqual([]);
  });

  it.each(["en", "ar"])("lets the administrator edit and issue a draft in %s", async (locale) => {
    mocks.locale = locale;
    const html = await render(InvoicePage(invoiceParams));
    expect(mocks.getInvoiceView).toHaveBeenCalledWith("inv-1", { supplierKey: "PLATFORM" });
    expect(mocks.getInvoiceDetail).toHaveBeenCalledWith("inv-1", { supplierKey: "PLATFORM" });
    expect(html).toContain('name="supplyDate"');
    expect(html).toContain('name="buyer.street"');
    expect(html).toContain(messages[locale as "en" | "ar"].adminZatca.invoice.issue);
    expect(errors).toEqual([]);
  });

  it("offers a credit note and a correction on an issued invoice", async () => {
    mocks.getInvoiceDetail.mockResolvedValue({ ...detail, locked: true, canCreditByHand: true, remaining: "28.75" });
    const html = await render(InvoicePage(invoiceParams));
    expect(html).toContain('name="amount"');
    expect(html).toContain(messages.en.adminZatca.invoice.correct);
    expect(html).not.toContain('name="supplyDate"');
  });

  it("answers a seller's invoice as not found, asking only as the platform", async () => {
    const missing = new ZatcaError("NOT_FOUND", "Invoice not found");
    mocks.getInvoiceView.mockRejectedValue(missing);
    mocks.getInvoiceDetail.mockRejectedValue(missing);
    await expect(InvoicePage(invoiceParams)).rejects.toThrow("notFound");
    await expect(PrintPage({ ...invoiceParams, ...search({ document: "doc-1" }) })).rejects.toThrow("notFound");
    expect(mocks.getInvoiceView).toHaveBeenLastCalledWith("inv-1", { supplierKey: "PLATFORM" }, "doc-1");
  });
});
