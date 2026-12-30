import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";
import { ZatcaError } from "@avenick/database";
import type { InvoiceView } from "@avenick/utils/invoice-view";
import ar from "../../../../messages/ar.json";
import en from "../../../../messages/en.json";

const mocks = vi.hoisted(() => ({ view: vi.fn(), signedIn: true, company: null as null | { companyId: string }, locale: "en" }));
vi.stubGlobal("React", React);
vi.mock("@/lib/auth-instance", () => ({ auth: async () => ({ user: { id: "buyer" }, authAt: 1 }) }));
vi.mock("@/lib/durable-session", () => ({ hasDurableCustomerSession: async () => mocks.signedIn }));
vi.mock("@/lib/b2b", () => ({ getB2BContext: async () => mocks.company }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND"); } }));
vi.mock("next-intl/server", () => ({
  getLocale: async () => mocks.locale,
  getTranslations: async (namespace: "einvoicing") =>
    createTranslator({ locale: mocks.locale, messages: mocks.locale === "ar" ? ar : en, namespace }),
}));
vi.mock("@avenick/database", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@avenick/database")>()),
  getInvoiceView: mocks.view,
}));
import Page from "../[id]/print/page";

const view: InvoiceView = {
  id: "invoice-1", documentId: "document-2", kind: "INVOICE", profile: "STANDARD", status: "CLEARED", locked: true,
  isTest: true, environment: "SANDBOX", number: "SBX-INV-000002", uuid: "uuid", orderId: "order-9", orderNumber: "ORD-9",
  issueDate: "2026-12-01", issueTime: "10:00:00", supplyDate: null, currency: "SAR", paymentMeans: "10",
  purchaseOrderRef: null, notes: null, paymentTerms: null, bankDetails: null, footerNote: null,
  seller: { nameEn: "Example Supplier", nameAr: "مورد", vatNumber: "399999999900003", id: null, address: null, addressEn: null },
  buyer: null, thirdParty: false, reference: null, lines: [],
  totals: { beforeDiscount: "100.00", discount: "0.00", taxable: "100.00", vat: "15.00", total: "115.00", rounding: "0.00" },
  qr: "Q0xFQVJFRA==",
};

const render = async (query: Record<string, string | string[]> = {}) =>
  renderToStaticMarkup(await Page({ params: Promise.resolve({ id: "invoice-1" }), searchParams: Promise.resolve(query) }));

beforeEach(() => {
  mocks.view.mockReset().mockResolvedValue(view);
  mocks.signedIn = true;
  mocks.company = null;
  mocks.locale = "en";
});

it("reads as the session's buyer and prints the document asked for", async () => {
  mocks.company = { companyId: "their-company" };

  const html = await render({ document: "document-2", companyId: "another", supplierKey: "another" });

  expect(mocks.view).toHaveBeenCalledWith("invoice-1", { buyer: { userId: "buyer", companyId: "their-company" } }, "document-2");
  expect(html).toContain("invoice-sheet");
  expect(html).toContain("SBX-INV-000002");
  expect(html).toContain('href="/api/invoices/invoice-1/xml?document=document-2"');
  expect(html).toContain('href="/orders/order-9"');
  // Only the sheet is meant for paper.
  expect(html).toMatch(/class="[^"]*print:hidden[^"]*"><a [^>]*href="\/orders\/order-9"/);
});

it("ignores a repeated document parameter", async () => {
  await render({ document: ["a", "b"] });
  expect(mocks.view).toHaveBeenCalledWith("invoice-1", { buyer: { userId: "buyer", companyId: null } }, undefined);
});

it("answers not found for anything this buyer may not see", async () => {
  mocks.view.mockRejectedValue(new ZatcaError("NOT_FOUND", "Invoice not found"));
  await expect(render()).rejects.toThrow("NEXT_NOT_FOUND");
});

it("reads nothing for a revoked session", async () => {
  mocks.signedIn = false;
  await expect(render()).rejects.toThrow("NEXT_NOT_FOUND");
  expect(mocks.view).not.toHaveBeenCalled();
});

it("labels the toolbar in Arabic", async () => {
  mocks.locale = "ar";
  const html = await render();
  expect(html).toContain(ar.einvoicing.backToOrder);
  expect(html).toContain(ar.einvoicing.print);
});
