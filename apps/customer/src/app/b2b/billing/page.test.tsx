// @vitest-environment jsdom
import * as React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

const invoice = vi.hoisted(() => ({ paymentStatus: "PAID" }));
vi.mock("@avenick/database", async (importOriginal) => {
  const { Prisma } = await importOriginal<typeof import("@avenick/database")>();
  return {
    Prisma,
    listBuyerDocuments: async () => [],
    db: { taxInvoice: { findMany: async () => [{
      id: "invoice", invoiceNumber: "INV-1", currency: "AED", issuedAt: new Date("2020-01-01"),
      totalAmount: new Prisma.Decimal(100), vatAmount: new Prisma.Decimal(5),
      order: { paymentStatus: invoice.paymentStatus, purchaseOrder: null },
    }] } },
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
