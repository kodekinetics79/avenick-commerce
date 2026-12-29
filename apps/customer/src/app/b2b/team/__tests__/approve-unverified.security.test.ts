import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ find: vi.fn(), transaction: vi.fn(), updateMany: vi.fn() }));
vi.mock("@avenick/database", () => ({
  db: { companyJoinRequest: { findUnique: mocks.find }, $transaction: mocks.transaction },
  updateGovernedCompanyMember: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/b2b", () => ({
  getB2BContext: async () => ({ userId: "admin", companyId: "company", member: { role: "COMPANY_ADMIN" }, company: { nameEn: "Co" } }),
}));
vi.mock("@/components/b2b/action-i18n", () => ({ actionT: () => (key: string) => key }));
vi.mock("@/lib/email", () => ({ sendInviteEmail: vi.fn(), sendJoinApprovedEmail: vi.fn() }));

import { approveJoinRequest } from "../actions";

const request = { id: "jr1", companyId: "company", userId: "u1", status: "REJECTED", department: null, user: { email: "a@b.test", firstName: "A" } };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.updateMany.mockResolvedValue({ count: 0 });
  mocks.transaction.mockImplementation((run) => run({ companyJoinRequest: { updateMany: mocks.updateMany } }));
});

it("refuses a rejected request whose address was never confirmed", async () => {
  mocks.find.mockResolvedValue({ ...request, emailVerifiedAt: null });
  expect(await approveJoinRequest("jr1", {}, new FormData())).toEqual({ error: "act.join.notConfirmed" });
  expect(mocks.transaction).not.toHaveBeenCalled();
});

it("keeps the confirmation requirement in the write itself", async () => {
  mocks.find.mockResolvedValue({ ...request, emailVerifiedAt: new Date() });
  await approveJoinRequest("jr1", {}, new FormData());
  expect(mocks.updateMany.mock.calls[0]![0].where).toMatchObject({ emailVerifiedAt: { not: null } });
});
