import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), member: vi.fn() }));
vi.stubGlobal("React", React);
vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("@avenick/database", () => ({ db: { companyMember: { findUnique: mocks.member } } }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT ${path}`);
  },
}));
vi.mock("@avenick/ui", () => ({ Button: "button", Eyebrow: "div", StatusPill: "span" }));
vi.mock("@/components/layout/main-layout", () => ({ MainLayout: "main" }));
vi.mock("@/components/b2b/i18n", () => ({ getB2BT: async () => (key: string) => key }));
vi.mock("./company-completion-form", () => ({ CompanyCompletionForm: "form" }));
import Page from "./page";
const cutoff = new Date("2026-12-26T12:00:00Z");
const at = cutoff.getTime() / 1000;
const member = {
  role: "COMPANY_ADMIN",
  isActive: true,
  company: { nameEn: "Company", status: "INFO_REQUESTED", deletedAt: null },
  user: { role: "CONSUMER", status: "ACTIVE", deletedAt: null, sessionsValidAfter: cutoff },
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.member.mockResolvedValue(member);
});
describe("company completion page session cutoff", () => {
  it.each([at - 1, undefined])(
    "refuses revoked or undated sessions (authAt=%s)",
    async (authAt) => {
      mocks.auth.mockResolvedValue({ user: { id: "owner" }, authAt });
      await expect(Page()).rejects.toThrow("REDIRECT /b2b/register");
    },
  );
  it.each(["fresh", "no-cutoff"])("preserves %s access", async (kind) => {
    mocks.auth.mockResolvedValue({
      user: { id: "owner" },
      ...(kind === "fresh" ? { authAt: at + 1 } : {}),
    });
    if (kind === "no-cutoff")
      mocks.member.mockResolvedValue({
        ...member,
        user: { ...member.user, sessionsValidAfter: null },
      });
    expect(React.isValidElement(await Page())).toBe(true);
    expect(mocks.member).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          user: { select: expect.objectContaining({ sessionsValidAfter: true }) },
        }),
      }),
    );
  });
});
