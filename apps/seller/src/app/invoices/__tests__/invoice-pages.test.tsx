import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InvoiceWorkbench } from "@avenick/ui/invoicing";
import type { InvoiceView } from "@avenick/utils/invoice-view";
import { withZatcaMessages } from "@avenick/utils/zatca-messages";
import shared from "../../../../../../packages/utils/src/zatca-messages/en.json";
import own from "../../../../messages/en.json";

/** The portal's words with the shared invoicing ones, as i18n/request.ts serves them. */
const en = { ...own, sellerInvoicing: withZatcaMessages(own.sellerInvoicing, "en") as typeof own.sellerInvoicing & typeof shared };

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  user: vi.fn(),
  owner: vi.fn(),
  membership: vi.fn(),
  view: vi.fn(),
  detail: vi.fn(),
}));
vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("@avenick/database", async () => {
  const actual = await vi.importActual<typeof import("@avenick/database")>("@avenick/database");
  return {
    ...actual,
    db: {
      user: { findUnique: mocks.user },
      sellerProfile: { findUnique: mocks.owner },
      sellerMembership: { findUnique: mocks.membership },
    },
    getInvoiceView: mocks.view,
    getInvoiceDetail: mocks.detail,
  };
});
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
  notFound: () => {
    throw new Error("notFound");
  },
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/components/layout/seller-layout", () => ({
  SellerLayout: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const { withZatcaMessages } = await import("@avenick/utils/zatca-messages");
  const own = (await import("../../../../messages/en.json")).default;
  const messages = { ...own, sellerInvoicing: withZatcaMessages(own.sellerInvoicing, "en") as typeof own.sellerInvoicing };
  return {
    getLocale: async () => "en",
    getTranslations: async (namespace: "sellerInvoicing") => createTranslator({ locale: "en", messages, namespace }),
  };
});

import { ZatcaError } from "@avenick/database";
import InvoicePage from "../[id]/page";
import PrintPage from "../[id]/print/page";
import { creditNoteAction } from "../actions";

const copy = en.sellerInvoicing.invoice;
const seller = { id: "seller-1", userId: "owner-1", status: "ACTIVE", deletedAt: null, businessNameEn: "Example Supplier", tier: "STANDARD" };
const account = (id: string, role: string) => ({ id, role, status: "ACTIVE", deletedAt: null, sessionsValidAfter: null });

function signIn(as: "owner" | string[]) {
  const id = as === "owner" ? "owner-1" : "staff-1";
  const role = as === "owner" ? "SELLER_OWNER" : "SELLER_STAFF";
  mocks.auth.mockResolvedValue({ user: { id, role } });
  mocks.user.mockResolvedValue(account(id, role));
  mocks.owner.mockResolvedValue(seller);
  mocks.membership.mockResolvedValue({ userId: id, sellerId: seller.id, isActive: true, permissions: as === "owner" ? [] : as, seller });
}

const party = { nameEn: "Example Buyer", nameAr: null, vatNumber: null, id: null, address: null, addressEn: null };
const view = (over: Partial<InvoiceView> = {}): InvoiceView => ({
  id: "inv-1",
  documentId: null,
  kind: "INVOICE",
  profile: "SIMPLIFIED",
  status: "DRAFT",
  locked: false,
  isTest: false,
  environment: null,
  number: null,
  uuid: null,
  orderNumber: "ORD-1001",
  issueDate: null,
  issueTime: null,
  supplyDate: null,
  currency: "SAR",
  paymentMeans: "30",
  purchaseOrderRef: null,
  notes: null,
  paymentTerms: null,
  bankDetails: null,
  footerNote: null,
  seller: { ...party, nameEn: "Example Supplier", nameAr: "مورد تجريبي", vatNumber: "399999999900003" },
  buyer: party,
  thirdParty: false,
  reference: null,
  lines: [
    { nameEn: "Test Item", nameAr: "صنف تجريبي", sku: null, quantity: 1, unitPrice: "100.00", discount: "0.00", taxable: "100.00", vatRate: "15", vatAmount: "15.00", total: "115.00" },
  ],
  totals: { beforeDiscount: "100.00", discount: "0.00", taxable: "100.00", vat: "15.00", total: "115.00", rounding: "0.00" },
  qr: null,
  ...over,
});

const detail = (over: Record<string, unknown> = {}) => ({
  orderId: "order-1",
  orderNumber: "ORD-1001",
  locked: false,
  legacy: false,
  holdReason: null,
  cancelled: false,
  correctionPending: false,
  draft: { supplyDate: null, purchaseOrderRef: null, paymentTerms: null, notes: null, buyerDetails: null },
  documents: [],
  refundOwed: false,
  cancellationOwed: false,
  canCreditByHand: false,
  remaining: null,
  ...over,
});

const document = (over: Record<string, unknown> = {}) => ({
  id: "doc-1", number: "INV-000001", kind: "INVOICE", status: "REPORTED", total: "115.00",
  issuedAt: new Date("2026-12-30T11:00:00Z"), isTest: false, voided: false, hasXml: true, errors: [], ...over,
});

const issued = () => {
  mocks.view.mockResolvedValue(view({ locked: true, status: "REPORTED", number: "INV-000001", documentId: "doc-1", issueDate: "2026-12-30", issueTime: "14:00:00", qr: "QR" }));
  mocks.detail.mockResolvedValue(detail({ locked: true, documents: [document()], canCreditByHand: true, remaining: "115.00" }));
};

const params = Promise.resolve({ id: "inv-1" });
async function render(node: React.ReactNode) {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">{node}</NextIntlClientProvider>,
  );
}
const page = async () => render(await InvoicePage({ params }));

/** The element of the page that posts to this action, with the props it was given. */
function formFor(node: React.ReactNode, action: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(node)) return node.map((child) => formFor(child, action)).find(Boolean);
  if (!React.isValidElement<Record<string, unknown>>(node)) return undefined;
  // The shared workbench has no state of its own: what it draws is what the page posts.
  if (node.type === InvoiceWorkbench) return formFor(InvoiceWorkbench(node.props as Parameters<typeof InvoiceWorkbench>[0]), action);
  return node.props.action === action ? node.props : formFor(node.props.children as React.ReactNode, action);
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.clearAllMocks();
  signIn("owner");
  mocks.view.mockResolvedValue(view());
  mocks.detail.mockResolvedValue(detail());
});
afterEach(() => vi.unstubAllGlobals());

describe("who may open an invoice", () => {
  it("refuses staff without finance.view before any invoice is read", async () => {
    signIn(["orders.view", "settings.manage"]);
    await expect(InvoicePage({ params })).rejects.toThrow("redirect:/forbidden");
    await expect(PrintPage({ params, searchParams: Promise.resolve({}) })).rejects.toThrow("redirect:/forbidden");
    expect(mocks.view).not.toHaveBeenCalled();
    expect(mocks.detail).not.toHaveBeenCalled();
  });

  it("answers another supplier's invoice as not found, asking only within the session's supplier", async () => {
    mocks.view.mockRejectedValue(new ZatcaError("NOT_FOUND", "Invoice not found"));
    mocks.detail.mockRejectedValue(new ZatcaError("NOT_FOUND", "Invoice not found"));
    await expect(InvoicePage({ params })).rejects.toThrow("notFound");
    await expect(PrintPage({ params, searchParams: Promise.resolve({}) })).rejects.toThrow("notFound");
    expect(mocks.view).toHaveBeenCalledWith("inv-1", { supplierKey: "seller-1" }, undefined);
    expect(mocks.detail).toHaveBeenCalledWith("inv-1", { supplierKey: "seller-1" });
  });
});

describe("a draft", () => {
  it("can be edited and issued by someone who manages settings, with a confirmation", async () => {
    const html = await page();
    expect(html).toContain(copy.draftState);
    for (const name of ["supplyDate", "purchaseOrderRef", "paymentTerms", "notes", "buyer.name", "buyer.city", "buyerBefore"]) {
      expect(html).toContain(`name="${name}"`);
    }
    expect(html).toContain('value="Example Buyer"');
    expect(html).toContain(copy.issue);
    expect(html).toMatch(/<input[^>]*type="checkbox"[^>]*required=""/);
    expect(html).toContain("Test Item");
  });

  it("is only read by someone who may view finance", async () => {
    signIn(["finance.view"]);
    const html = await page();
    expect(html).not.toContain("<form");
    expect(html).not.toContain('name="paymentTerms"');
    expect(html).toContain("Test Item");
  });

  it("says why it is held, in words, and offers to check again", async () => {
    mocks.detail.mockResolvedValue(detail({ holdReason: "The supplier has no tax profile" }));
    const html = await page();
    expect(html).toContain(copy.heldTitle);
    expect(html).toContain(copy.checkAgain);
  });

  it("cannot be issued again while the credit note of a correction is unanswered", async () => {
    mocks.detail.mockResolvedValue(detail({ correctionPending: true, documents: [document(), document({ id: "doc-2", kind: "CREDIT_NOTE", status: "PENDING", number: "CRN-000001" })] }));
    const html = await page();
    expect(html).toContain(copy.correctionPending);
    expect(html).not.toContain(`>${copy.issue}<`);
    expect(html).toContain(copy.send);
  });
});

describe("an issued invoice", () => {
  it("is read-only, with its documents, print and XML", async () => {
    issued();
    const html = await page();
    expect(html).toContain(copy.lockedState);
    for (const name of ["paymentTerms", "notes", "buyer.name", "supplyDate"]) expect(html).not.toContain(`name="${name}"`);
    expect(html).not.toContain(`>${copy.issue}<`);
    expect(html).not.toContain(copy.saveDraft);
    expect(html).toContain("INV-000001");
    expect(html).toContain('href="/invoices/inv-1/print?document=doc-1"');
    expect(html).toContain('href="/api/invoices/inv-1/xml?document=doc-1"');
  });

  it("offers no XML where there is no copy to give, as with a sandbox standard invoice", async () => {
    mocks.detail.mockResolvedValue(detail({ locked: true, documents: [document({ status: "CLEARED", isTest: true, hasXml: false })] }));
    const html = await page();
    expect(html).toContain('href="/invoices/inv-1/print?document=doc-1"');
    expect(html).not.toContain("/api/invoices/inv-1/xml");
  });

  it("offers a hand credit note only when the services allow one, numbered by what was on screen", async () => {
    issued();
    const html = await page();
    expect(html).toContain(copy.makeCredit);
    expect(html).toContain('name="seen" value="1"');

    mocks.detail.mockResolvedValue(detail({ locked: true, documents: [document()], canCreditByHand: false, refundOwed: true, remaining: "115.00" }));
    const owed = await page();
    expect(owed).not.toContain(copy.makeCredit);
    expect(owed).toContain(copy.refundOwed);
    expect(owed).toContain(copy.retryCredit);
  });

  it("empties the credit note form once it is sent, so that another click cannot repeat it", async () => {
    issued();
    expect(formFor(await InvoicePage({ params }), creditNoteAction)).toMatchObject({ clearOnSubmit: true });
  });

  it("offers the retry for a cancelled order whose note a seller without the agreement must sign", async () => {
    issued();
    const owed = { locked: true, cancelled: true, cancellationOwed: true, documents: [document()], remaining: "115.00" };
    const holdReason = "A credit note could not be issued: Accept platform invoicing in the tax settings so this credit note can be issued";
    for (const over of [{ holdReason }, {}]) {
      mocks.detail.mockResolvedValue(detail({ ...owed, ...over }));
      const html = await page();
      expect(html).toContain(copy.cancelledOwed);
      expect(html).toContain(`>${copy.retryCredit}<`);
      expect(html).not.toContain(copy.makeCredit);
    }

    signIn(["finance.view"]);
    expect(await page()).not.toContain(copy.retryCredit);
  });

  it("offers no retry for a cancelled order that is already credited or has its note pending", async () => {
    issued();
    mocks.detail.mockResolvedValue(detail({ locked: true, cancelled: true, documents: [document()], remaining: "0.00" }));
    const html = await page();
    expect(html).not.toContain(copy.retryCredit);
    expect(html).not.toContain(copy.cancelledOwed);
  });

  it("shows a set-aside document as voided, not as refused by the authority", async () => {
    issued();
    mocks.detail.mockResolvedValue(detail({ locked: true, documents: [document({ status: "REJECTED", voided: true })] }));
    const html = await page();
    expect(html).toContain(copy.voided);
    expect(html).not.toContain(copy.statuses.REJECTED);
    mocks.detail.mockResolvedValue(detail({ locked: true, documents: [document({ status: "REJECTED", voided: false })] }));
    const refused = await page();
    expect(refused).toContain(copy.statuses.REJECTED);
    expect(refused).toContain(copy.kinds.INVOICE);
  });
});

describe("the print page", () => {
  it("draws the asked document alone", async () => {
    issued();
    const html = await render(await PrintPage({ params, searchParams: Promise.resolve({ document: "doc-1" }) }));
    expect(mocks.view).toHaveBeenCalledWith("inv-1", { supplierKey: "seller-1" }, "doc-1");
    expect(html).toContain('class="invoice-sheet"');
    expect(html).toContain(copy.printButton);
    expect(html).not.toContain("<form");
  });
});
