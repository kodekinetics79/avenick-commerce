import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ context: vi.fn(), invoice: vi.fn(), document: vi.fn(), documents: vi.fn() }));
vi.mock("@/lib/seller-server", () => ({
  getServerSellerContext: mocks.context,
  sellerHasPermission: (context: { permissions: string[] }, permission: string) => context.permissions.includes(permission),
}));
vi.mock("@avenick/database", async () => ({
  invoiceDocuments: (await vi.importActual<typeof import("@avenick/database")>("@avenick/database")).invoiceDocuments,
  db: { taxInvoice: { findFirst: mocks.invoice }, zatcaDocument: { findFirst: mocks.document, findMany: mocks.documents } },
}));

import { GET } from "./route";

const get = (query = "") =>
  GET(new Request(`http://seller.test/api/invoices/inv-1/xml${query}`), { params: Promise.resolve({ id: "inv-1" }) });
const invoice = { invoiceNo: "INV-000001", signedXml: "<signed/>", _count: { zatcaDocuments: 1 } };
/** The one document there is, asked for by id or as the invoice itself. */
const served = (document: object | null) => {
  mocks.document.mockResolvedValue(document);
  mocks.documents.mockResolvedValue(document ? [{ documentKey: "INVOICE:1", ...document }] : []);
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.context.mockResolvedValue({ seller: { id: "seller-1" }, permissions: ["finance.view"] });
  mocks.invoice.mockResolvedValue(invoice);
  served({ number: "INV-000001", status: "REPORTED", signedXml: "<signed/>", clearedXml: null });
});

describe("the seller's XML download", () => {
  it("serves the cleared XML of a cleared document, never the unsigned-by-the-authority one", async () => {
    served({ number: "INV-000002", status: "CLEARED", signedXml: "<signed/>", clearedXml: "<cleared/>" });
    const response = await get();
    expect(await response.text()).toBe("<cleared/>");
    expect(response.headers.get("Content-Disposition")).toContain("INV-000002.xml");

    served({ number: "INV-000002", status: "CLEARED", signedXml: "<signed/>", clearedXml: null });
    expect((await get()).status).toBe(404);
  });

  it("serves a reported document as signed", async () => {
    expect(await (await get()).text()).toBe("<signed/>");
  });

  it("serves the latest issue of the invoice, though another unit's counter is higher", async () => {
    const issue = (n: number) => ({ documentKey: `INVOICE:${n}`, number: `INV-${n}`, status: "REPORTED", signedXml: `<issue-${n}/>`, clearedXml: null });
    // As the database returns them by counter: the old test unit's counter is far ahead.
    mocks.documents.mockResolvedValue([issue(2), issue(10), issue(1)]);
    mocks.document.mockResolvedValue(issue(1));
    expect(await (await get()).text()).toBe("<issue-10/>");
    expect(mocks.documents.mock.calls[0]![0].where).toEqual({
      taxInvoiceId: "inv-1",
      supplierKey: "seller-1",
      status: { in: ["REPORTED", "CLEARED"] },
      documentKey: { startsWith: "INVOICE:" },
    });
  });

  it("looks only for this supplier's accepted document of this invoice", async () => {
    await get("?document=doc-9");
    expect(mocks.document.mock.calls[0]![0].where).toEqual({
      taxInvoiceId: "inv-1",
      supplierKey: "seller-1",
      status: { in: ["REPORTED", "CLEARED"] },
      id: "doc-9",
    });
    expect(mocks.invoice.mock.calls[0]![0].where).toMatchObject({ id: "inv-1", sellerId: "seller-1" });
  });

  it("does not fall back to the invoice when the asked document is not there", async () => {
    served(null);
    expect((await get("?document=doc-9")).status).toBe(404);
    expect((await get()).status).toBe(404);
  });

  it("keeps serving a record from before signed documents", async () => {
    served(null);
    mocks.invoice.mockResolvedValue({ ...invoice, _count: { zatcaDocuments: 0 } });
    expect(await (await get()).text()).toBe("<signed/>");
  });

  it("refuses a viewer without finance.view and another supplier's invoice", async () => {
    mocks.context.mockResolvedValue({ seller: { id: "seller-1" }, permissions: [] });
    expect((await get()).status).toBe(403);
    mocks.context.mockResolvedValue({ seller: { id: "seller-1" }, permissions: ["finance.view"] });
    mocks.invoice.mockResolvedValue(null);
    expect((await get()).status).toBe(404);
    expect(mocks.document).not.toHaveBeenCalled();
  });
});
