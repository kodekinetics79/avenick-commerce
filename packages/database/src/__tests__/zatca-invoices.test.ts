import { describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { ensureSellerInvoiceDrafts, submitZatcaInvoice } from "../services/zatca-invoices";

const stored = vi.hoisted(() => ({ findUnique: vi.fn(), updateMany: vi.fn(), update: vi.fn() }));
vi.mock("../client", () => ({ db: { taxInvoice: stored } }));

function paidOrder() {
  return {
    id: "order-1",
    orderNumber: "AV-1001",
    paymentStatus: "PAID",
    currency: "SAR",
    companyId: "company-1",
    shippingAddress: { line1: "King Road", city: "Riyadh", country: "SA" },
    user: { firstName: "Buyer", lastName: "One" },
    company: {
      nameEn: "Buyer Co",
      nameAr: "شركة المشتري",
      vatNumber: "310000000000003",
      crNumber: "1010000000",
      country: "SA",
      city: "Riyadh",
    },
    items: [
      {
        sellerId: "seller-a",
        sku: "A-1",
        nameEn: "Cable",
        nameAr: "كابل",
        quantity: 2,
        unitPrice: new Prisma.Decimal(100),
        vatRate: new Prisma.Decimal(15),
        vatAmount: new Prisma.Decimal(30),
        total: new Prisma.Decimal(230),
      },
      {
        sellerId: "seller-b",
        sku: "B-1",
        nameEn: "Plug",
        nameAr: "قابس",
        quantity: 1,
        unitPrice: new Prisma.Decimal(50),
        vatRate: new Prisma.Decimal(15),
        vatAmount: new Prisma.Decimal(7.5),
        total: new Prisma.Decimal(57.5),
      },
    ],
  };
}

function transaction(order = paidOrder()) {
  type UpsertArg = {
    where: { orderId_sellerId: { orderId: string; sellerId: string } };
    create: Record<string, any>;
  };
  const upsert = vi.fn(async ({ create }: UpsertArg) => ({
    id: `invoice-${create.sellerId}`,
    ...create,
  }));
  return {
    order: { findUnique: vi.fn(async () => order) },
    sellerProfile: {
      findMany: vi.fn(async () => [
        {
          id: "seller-a",
          businessNameEn: "Seller A",
          businessNameAr: "البائع أ",
          crNumber: "CR-A",
          vatNumber: "VAT-A",
          country: "SA",
          city: "Riyadh",
        },
        {
          id: "seller-b",
          businessNameEn: "Seller B",
          businessNameAr: "البائع ب",
          crNumber: "CR-B",
          vatNumber: "VAT-B",
          country: "SA",
          city: "Jeddah",
        },
      ]),
    },
    taxInvoice: { upsert },
    auditLog: { create: vi.fn() },
    $executeRaw: vi.fn(),
    upsert,
  };
}

describe("seller-scoped ZATCA invoice drafts", () => {
  it("creates one idempotent draft per legal seller with only that seller's totals", async () => {
    const tx = transaction();
    await ensureSellerInvoiceDrafts(tx as never, "order-1");

    expect(tx.upsert).toHaveBeenCalledTimes(2);
    const calls = tx.upsert.mock.calls.map(([arg]) => arg);
    expect(calls.map((arg) => arg.where.orderId_sellerId)).toEqual([
      { orderId: "order-1", sellerId: "seller-a" },
      { orderId: "order-1", sellerId: "seller-b" },
    ]);
    expect(calls[0].create.totalAmount.toFixed(2)).toBe("230.00");
    expect(calls[0].create.vatAmount.toFixed(2)).toBe("30.00");
    expect(calls[1].create.totalAmount.toFixed(2)).toBe("57.50");
    expect(calls[1].create.vatAmount.toFixed(2)).toBe("7.50");
    expect(calls[0].create.invoiceType).toBe("STANDARD");
  });

  it("refuses to materialise invoices before payment is fully settled", async () => {
    const tx = transaction({ ...paidOrder(), paymentStatus: "PARTIALLY_PAID" } as never);
    await expect(ensureSellerInvoiceDrafts(tx as never, "order-1")).rejects.toThrow("paid order");
    expect(tx.upsert).not.toHaveBeenCalled();
  });

  it("fails closed when an order references a missing seller", async () => {
    const tx = transaction();
    tx.sellerProfile.findMany.mockResolvedValueOnce([
      {
        id: "seller-a",
        businessNameEn: "Seller A",
        businessNameAr: "",
        crNumber: "CR-A",
        vatNumber: "VAT-A",
        country: "SA",
        city: "Riyadh",
      },
    ]);
    await expect(ensureSellerInvoiceDrafts(tx as never, "order-1")).rejects.toThrow(
      "missing seller",
    );
    expect(tx.upsert).not.toHaveBeenCalled();
  });
});

describe("submitting a signed invoice", () => {
  it.each([
    ["SANDBOX", "developer-portal"],
    ["SIMULATION", "simulation"],
    ["PRODUCTION", "core"],
  ])("sends a %s invoice to that environment's gateway only", async (environment, gateway) => {
    vi.stubEnv("ZATCA_CREDENTIALS_JSON", JSON.stringify({ test: { username: "user", secret: "test-only" } }));
    stored.findUnique.mockResolvedValueOnce({
      id: "invoice-1",
      sellerId: "seller-a",
      invoiceType: "SIMPLIFIED",
      submissionStatus: "READY",
      signedXml: "<Invoice/>",
      invoiceHash: "hash",
      invoiceNo: "INV-1",
      invoiceUuid: "uuid-1",
      seller: {
        country: "SA",
        zatcaConfiguration: { enabled: true, environment, credentialReference: "test" },
      },
    });
    stored.updateMany.mockResolvedValueOnce({ count: 1 });
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ reportingStatus: "REPORTED" })));

    await submitZatcaInvoice("invoice-1", fetcher as never);

    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledWith(
      `https://gw-fatoora.zatca.gov.sa/e-invoicing/${gateway}/invoices/reporting/single`,
      expect.anything(),
    );
    vi.unstubAllEnvs();
  });
});
