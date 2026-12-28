import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  findMember: vi.fn(),
  lockCompany: vi.fn(async () => undefined),
  updateCompany: vi.fn(),
  createAudit: vi.fn(async () => ({})),
}));

const tx = {
  companyMember: { findUnique: mocks.findMember },
  company: { updateMany: mocks.updateCompany },
  auditLog: { create: mocks.createAudit },
};

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
}));
vi.mock("next/headers", () => ({ cookies: () => ({ get: () => undefined }) }));
vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("@avenick/utils", () => ({ claimableDomainOf: () => "buyer.example" }));
vi.mock("@avenick/database", () => ({
  AuditAction: { UPDATE: "UPDATE" },
  Country: { AE: "AE", SA: "SA", QA: "QA", KW: "KW", OM: "OM", BH: "BH" },
  lockCompanyApprovalRows: mocks.lockCompany,
  db: { $transaction: vi.fn(async (run: (client: typeof tx) => unknown) => run(tx)) },
}));

import { completeCompanyAction } from "./actions";

const member = {
  companyId: "company-1",
  isActive: true,
  role: "COMPANY_ADMIN",
  company: { status: "INFO_REQUESTED", deletedAt: null },
  user: {
    sessionsValidAfter: null,
    email: "owner@buyer.example",
    role: "COMPANY_ADMIN",
    status: "ACTIVE",
    deletedAt: null,
  },
};

function validForm() {
  const form = new FormData();
  form.set("nameEn", "Buyer Industries");
  form.set("crNumber", "CR-100");
  form.set("industry", "INDUSTRIAL_SUPPLIES");
  form.set("size", "MEDIUM");
  form.set("country", "AE");
  form.set("city", "Dubai");
  return form;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockReset();
  mocks.findMember.mockReset();
  mocks.auth.mockResolvedValue({ user: { id: "owner-1" } });
  mocks.findMember.mockResolvedValueOnce({ companyId: "company-1" }).mockResolvedValueOnce(member);
  mocks.updateCompany.mockResolvedValue({ count: 1 });
});

describe("company-owner completion governance", () => {
  it("shares the admin company lock and re-reads authority before changing status", async () => {
    await expect(completeCompanyAction(validForm())).rejects.toThrow("REDIRECT /b2b/register");

    const [firstLookup, secondLookup] = mocks.findMember.mock.invocationCallOrder;
    expect(firstLookup).toBeLessThan(mocks.lockCompany.mock.invocationCallOrder[0]!);
    expect(mocks.lockCompany).toHaveBeenCalledWith(tx, ["company-1"]);
    expect(mocks.lockCompany.mock.invocationCallOrder[0]).toBeLessThan(secondLookup!);
    expect(mocks.updateCompany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "company-1", status: "INFO_REQUESTED", deletedAt: null },
      data: expect.objectContaining({ status: "PENDING_VERIFICATION" }),
    }));
    expect(mocks.createAudit).toHaveBeenCalledOnce();
  });

  it("does not audit when the state compare-and-set loses a race", async () => {
    mocks.updateCompany.mockResolvedValue({ count: 0 });

    await expect(completeCompanyAction(validForm())).resolves.toEqual({
      ok: false,
      error: "This company is no longer waiting for profile completion. Refresh to see its current status.",
    });
    expect(mocks.createAudit).not.toHaveBeenCalled();
  });
});

const cutoff = new Date("2026-12-26T12:00:00Z");
const at = cutoff.getTime() / 1000;
describe("company completion session cutoff", () => {
  it.each([at - 1, undefined])("refuses revoked or undated sessions after the governance lock (authAt=%s)", async (authAt) => {
    mocks.auth.mockResolvedValue({ user: { id: "owner-1" }, authAt });
    mocks.findMember.mockReset().mockResolvedValueOnce({ companyId: "company-1" }).mockResolvedValueOnce({ ...member, user: { ...member.user, sessionsValidAfter: cutoff } });
    expect(await completeCompanyAction(validForm())).toMatchObject({ ok: false });
    expect(mocks.updateCompany).not.toHaveBeenCalled();
    expect(mocks.createAudit).not.toHaveBeenCalled();
  });
  it("allows a fresh sign-in after the cutoff", async () => {
    mocks.auth.mockResolvedValue({ user: { id: "owner-1" }, authAt: at + 1 });
    mocks.findMember.mockReset().mockResolvedValueOnce({ companyId: "company-1" }).mockResolvedValueOnce({ ...member, user: { ...member.user, sessionsValidAfter: cutoff } });
    await expect(completeCompanyAction(validForm())).rejects.toThrow("REDIRECT /b2b/register");
    expect(mocks.updateCompany).toHaveBeenCalledOnce();
    expect(mocks.findMember).toHaveBeenLastCalledWith(expect.objectContaining({ include: expect.objectContaining({ user: { select: expect.objectContaining({ sessionsValidAfter: true }) } }) }));
  });
});
