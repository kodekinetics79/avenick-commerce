import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  user: vi.fn(),
  b2bContext: vi.fn(),
  xml: vi.fn(),
}));

vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("@/lib/b2b", () => ({ getB2BContext: mocks.b2bContext }));
// What the buyer may have is decided in the database package, and proven there.
vi.mock("@avenick/database", () => ({
  db: { user: { findUnique: mocks.user } },
  getBuyerInvoiceXml: mocks.xml,
}));

import { GET } from "./route";

const params = { params: Promise.resolve({ id: "invoice-1" }) };
const get = (query = "") => GET(new NextRequest(`https://shop.test/api/invoices/invoice-1/xml${query}`), params);
const account = { role: "CONSUMER", status: "ACTIVE", deletedAt: null, sessionsValidAfter: null };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ user: { id: "former-member" } });
  mocks.user.mockResolvedValue(account);
  mocks.b2bContext.mockResolvedValue(null);
  mocks.xml.mockResolvedValue(null);
});

describe("invoice XML account boundary", () => {
  it("reads as the placing user alone once their membership has ended", async () => {
    const response = await get();

    expect(response.status).toBe(404);
    expect(mocks.xml).toHaveBeenCalledWith("invoice-1", { userId: "former-member", companyId: null }, undefined);
  });

  it("takes the company from the membership and never from the request", async () => {
    mocks.b2bContext.mockResolvedValue({ companyId: "their-company" });

    await get("?companyId=another&userId=another&supplierKey=another");

    expect(mocks.xml).toHaveBeenCalledWith("invoice-1", { userId: "former-member", companyId: "their-company" }, undefined);
  });

  it("serves the XML the database gives this buyer, as an attachment nobody caches", async () => {
    mocks.xml.mockResolvedValue({ number: "SBX/INV 100", supplierVatNumber: "399999999900003", xml: "<Invoice cleared />" });

    const response = await get("?document=document-2");

    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe("<Invoice cleared />");
    expect(mocks.xml).toHaveBeenCalledWith("invoice-1", { userId: "former-member", companyId: null }, "document-2");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="SBX_INV_100-399999999900003.xml"');
    expect(response.headers.get("content-type")).toBe("application/xml; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });
});

describe("invoice XML durable session cutoff", () => {
  it.each([
    ["revoked", 1000],
    ["undated", undefined],
  ])("refuses a %s session before any invoice query or payload", async (_label, authAt) => {
    mocks.auth.mockResolvedValue({ user: { id: "buyer" }, authAt });
    mocks.user.mockResolvedValue({ ...account, sessionsValidAfter: new Date(2000000) });
    mocks.xml.mockResolvedValue({ number: "PRIVATE", xml: "<PrivateInvoice />" });
    const response = await get();
    expect(response.status).toBe(401);
    expect(await response.text()).not.toContain("PrivateInvoice");
    expect(mocks.xml).not.toHaveBeenCalled();
    expect(mocks.b2bContext).not.toHaveBeenCalled();
  });

  it("serves a fresh session after the cutoff", async () => {
    mocks.auth.mockResolvedValue({ user: { id: "buyer" }, authAt: 2001 });
    mocks.user.mockResolvedValue({ ...account, sessionsValidAfter: new Date(2000000) });
    mocks.xml.mockResolvedValue({ number: "INV", xml: "<Invoice />" });
    const response = await get();
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("<Invoice />");
  });
});
