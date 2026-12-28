import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  user: vi.fn(),
  b2bContext: vi.fn(),
  findFirst: vi.fn(),
}));

vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("@/lib/b2b", () => ({ getB2BContext: mocks.b2bContext }));
vi.mock("@avenick/database", () => ({
  db: { user: { findUnique: mocks.user }, taxInvoice: { findFirst: mocks.findFirst } },
}));

import { GET } from "./route";

const params = { params: Promise.resolve({ id: "invoice-1" }) };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ user: { id: "former-member" } });
  mocks.user.mockResolvedValue({ role: "CONSUMER", status: "ACTIVE", deletedAt: null, sessionsValidAfter: null });
  mocks.b2bContext.mockResolvedValue(null);
  mocks.findFirst.mockResolvedValue(null);
});

describe("invoice XML account boundary", () => {
  it("does not treat the placing user as owner of a company order after membership ends", async () => {
    const response = await GET(new NextRequest("https://shop.test/api/invoices/invoice-1/xml"), params);

    expect(response.status).toBe(404);
    expect(mocks.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          order: {
            OR: [{ userId: "former-member", type: "B2C", companyId: null }],
          },
        }),
      }),
    );
  });

  it("still serves the placing user's personal B2C invoice", async () => {
    mocks.findFirst.mockResolvedValue({ invoiceNo: "INV-100", signedXml: "<Invoice />" });

    const response = await GET(new NextRequest("https://shop.test/api/invoices/invoice-1/xml"), params);

    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe("<Invoice />");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="INV-100.xml"');
  });
});


describe("invoice XML durable session cutoff", () => {
  it.each([
    ["revoked", 1000],
    ["undated", undefined],
  ])("refuses a %s session before any invoice query or payload", async (_label, authAt) => {
    mocks.auth.mockResolvedValue({ user: { id: "buyer" }, authAt });
    mocks.user.mockResolvedValue({ role: "CONSUMER", status: "ACTIVE", deletedAt: null, sessionsValidAfter: new Date(2000000) });
    mocks.findFirst.mockResolvedValue({ invoiceNo: "PRIVATE", signedXml: "<PrivateInvoice />" });
    const response = await GET(new NextRequest("https://shop.test/api/invoices/invoice-1/xml"), params);
    expect(response.status).toBe(401);
    expect(await response.text()).not.toContain("PrivateInvoice");
    expect(mocks.findFirst).not.toHaveBeenCalled();
    expect(mocks.b2bContext).not.toHaveBeenCalled();
  });

  it("serves a fresh session after the cutoff", async () => {
    mocks.auth.mockResolvedValue({ user: { id: "buyer" }, authAt: 2001 });
    mocks.user.mockResolvedValue({ role: "CONSUMER", status: "ACTIVE", deletedAt: null, sessionsValidAfter: new Date(2000000) });
    mocks.findFirst.mockResolvedValue({ invoiceNo: "INV", signedXml: "<Invoice />" });
    const response = await GET(new NextRequest("https://shop.test/api/invoices/invoice-1/xml"), params);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("<Invoice />");
  });
});
