// @vitest-environment jsdom
import * as React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

const invoice = vi.hoisted(() => ({ paymentStatus: "PAID" }));
const book = vi.hoisted(() => ({ rows: null as null | Record<string, unknown>[], documents: [] as Record<string, unknown>[] }));
vi.mock("@avenick/database", async (importOriginal) => {
  const { Prisma } = await importOriginal<typeof import("@avenick/database")>();
  return {
    Prisma,
    listBuyerDocuments: async () => [...book.documents],
    db: { taxInvoice: { findMany: async () => {
      const row = {
        id: "invoice", invoiceNo: "INV-1", currency: "AED", issuedAt: new Date("2020-01-01"),
        totalAmount: new Prisma.Decimal(100), vatAmount: new Prisma.Decimal(5),
        invoiceType: "SIMPLIFIED", submissionStatus: "REPORTED", signedXml: null, _count: { zatcaDocuments: 0 },
        order: { paymentStatus: invoice.paymentStatus, purchaseOrder: null },
      };
      return (book.rows ?? [{}]).map((fields) => ({ ...row, ...fields }));
    } } },
  };
});
vi.mock("@/lib/b2b", () => ({ getB2BContext: async () => ({ companyId: "company", company: { nameEn: "Company", country: "AE", paymentTerms: 30, creditLimit: null } }) }));
vi.mock("@/components/b2b/i18n", () => ({
  getB2B: async () => ({ t: (key: string) => key, f: { date: () => "date" } }),
  b2bMetadata: () => ({}),
}));
vi.mock("@/components/b2b/b2b-shell", () => ({ B2BShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
import Page from "./page";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each(["PAID", "REFUNDED"])("owes nothing on an invoice whose order is %s", async (status) => {
  vi.stubGlobal("React", React);
  invoice.paymentStatus = status;
  const { container } = render(await Page());
  expect(container.textContent).toContain("billing.status.paid");
  expect(container.textContent).not.toContain("billing.status.overdue");
});

it("offers XML only where the download would be served", async () => {
  vi.stubGlobal("React", React);
  const signed = { signedXml: "<Invoice/>" };
  const documents = { _count: { zatcaDocuments: 1 } };
  book.rows = [
    // Accepted, and listed for this buyer.
    { ...signed, ...documents, id: "listed", invoiceNo: "INV-10", invoiceType: "STANDARD", submissionStatus: "CLEARED" },
    // A sandbox unit's clearance leaves no cleared XML, so nothing is listed.
    { ...signed, ...documents, id: "sandbox", invoiceNo: "INV-11", invoiceType: "STANDARD", submissionStatus: "CLEARED" },
    // From before documents: a standard one only if it was cleared.
    { ...signed, id: "old-standard", invoiceNo: "INV-12", invoiceType: "STANDARD" },
    { ...signed, id: "old-simplified", invoiceNo: "INV-13" },
  ];
  book.documents = [
    {
      id: "document-9", taxInvoiceId: "listed", number: "INV-10", kind: "INVOICE", total: "115.00", currency: "SAR",
      issuedAt: new Date("2026-12-01"), isTest: true, supplierNameEn: "Example Supplier", supplierNameAr: "المورد التجريبي",
    },
  ];
  try {
    const { container } = render(await Page());
    const links = [...container.querySelectorAll('a[aria-label^="Download signed XML"]')].map((a) => a.getAttribute("href"));
    expect([...new Set(links)].sort()).toEqual(["/api/invoices/listed/xml?document=document-9", "/api/invoices/old-simplified/xml"]);
  } finally {
    book.rows = null;
    book.documents = [];
  }
});
