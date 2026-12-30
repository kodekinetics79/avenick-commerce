import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), user: vi.fn(), b2bContext: vi.fn(), findFirst: vi.fn() }));

vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("@/lib/b2b", () => ({ getB2BContext: mocks.b2bContext }));
vi.mock("@avenick/database", () => ({
  db: { user: { findUnique: mocks.user }, creditNote: { findFirst: mocks.findFirst } },
  renderCreditNoteXml: () => "<CreditNote />",
}));

import { GET } from "./route";

const get = () => GET(new NextRequest("https://shop.test/api/credit-notes/note-1/xml"), { params: Promise.resolve({ id: "note-1" }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ user: { id: "buyer" } });
  mocks.user.mockResolvedValue({ role: "CONSUMER", status: "ACTIVE", deletedAt: null, sessionsValidAfter: null });
  mocks.b2bContext.mockResolvedValue(null);
  mocks.findFirst.mockResolvedValue(null);
});

describe("credit note XML account boundary", () => {
  it("refuses a signed-out request before any query", async () => {
    mocks.auth.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
    expect(mocks.findFirst).not.toHaveBeenCalled();
  });

  it("scopes the note to the buyer's own orders and answers 404 otherwise", async () => {
    expect((await get()).status).toBe(404);
    expect(mocks.findFirst.mock.calls[0]![0].where).toEqual({
      id: "note-1",
      taxInvoice: { order: { OR: [{ userId: "buyer", type: "B2C", companyId: null }] } },
    });
  });

  it("serves the buyer's credit note as a private download", async () => {
    mocks.findFirst.mockResolvedValue({ creditNoteNo: "CN-000001" });
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="CN-000001.xml"');
  });
});
