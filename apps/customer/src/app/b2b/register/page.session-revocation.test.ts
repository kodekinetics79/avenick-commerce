import React, { type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TERMS_VERSION } from "@avenick/types/schemas";
const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  member: vi.fn(),
  user: vi.fn(),
  transaction: vi.fn(),
  current: vi.fn(),
  accept: vi.fn(),
  company: vi.fn(),
  duplicate: vi.fn(),
  audit: vi.fn(),
  locale: "en",
}));
vi.stubGlobal("React", React);
vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT ${path}`);
  },
}));
vi.mock("@avenick/auth", () => ({ clientIpFrom: vi.fn() }));
vi.mock("@/app/api/auth/register/business/route", () => ({ POST: vi.fn() }));
vi.mock("@avenick/database", () => ({
  db: {
    user: { findUnique: mocks.user },
    companyMember: { findUnique: mocks.member },
    $transaction: mocks.transaction,
  },
}));
vi.mock("@avenick/types", async () => import("@avenick/types/schemas"));
vi.mock("@avenick/utils", () => ({ claimableDomainOf: () => "buyer.example" }));
vi.mock("@avenick/utils/gcc-identifiers", () => ({
  checkIdentifier: () => ({ level: "allow" }),
  describeIdentifier: () => null,
}));
vi.mock("@avenick/ui", () => ({
  Button: "button",
  Dateline: "span",
  Eyebrow: "div",
  StatusPill: "span",
  Surface: "section",
  Timeline: "div",
}));
vi.mock("@/components/layout/main-layout", () => ({ MainLayout: "main" }));
vi.mock("@/components/auth/password-field", () => ({ ValidatedPasswordField: "input" }));
vi.mock("@/components/b2b/validated-form", () => ({
  ValidatedForm: "validated-form",
  ValidatedSelectField: "select",
  ValidatedTextField: "input",
}));
vi.mock("@/components/b2b/i18n", () => ({
  getB2B: async () => ({
    t: mocks.locale === "ar"
      ? (await vi.importActual<typeof import("@/components/b2b/messages")>("@/components/b2b/messages")).b2bT("ar")
      : (key: string) => key,
    f: { date: () => "date" }, locale: mocks.locale,
  }),
}));
vi.mock("@/components/b2b/messages", () => ({ b2bT: () => (key: string) => key }));
vi.mock("@/lib/backend", () => ({ backendUrl: vi.fn(), requestBaseUrl: vi.fn() }));
vi.mock("@/lib/page-metadata", () => ({ canonicalFor: vi.fn() }));
import Page from "./page";
const cutoff = new Date("2026-12-26T12:00:00Z");
const at = cutoff.getTime() / 1000;
const user = {
  id: "owner",
  email: "owner@buyer.example",
  role: "CONSUMER",
  status: "ACTIVE",
  deletedAt: null,
  sessionsValidAfter: cutoff,
  companyMember: null,
  companyJoinRequest: null,
};
const member = {
  isActive: true,
  role: "COMPANY_ADMIN",
  user,
  company: { nameEn: "Company", status: "ACTIVE", deletedAt: null },
};
const page = () => Page({ searchParams: Promise.resolve({}) });
type Action = (previous: object, form: FormData) => Promise<{ error?: string }>;
// Obtain the actual server action wired to the rendered registration form.
function findAction(node: ReactNode): Action | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const action = findAction(child);
      if (action) return action;
    }
  } else if (React.isValidElement<{ children?: ReactNode; action?: Action }>(node)) {
    if (node.type === "validated-form") return node.props.action;
    return findAction(node.props.children);
  }
}
function form() {
  const data = new FormData();
  for (const [key, value] of Object.entries({
    companyNameEn: "Buyer Company",
    crNumber: "CR-123456",
    industry: "TECHNOLOGY",
    companySize: "SMALL",
    country: "AE",
    city: "Dubai",
    acceptTerms: "on",
  }))
    data.set(key, value);
  return data;
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.locale = "en";
  mocks.auth.mockResolvedValue({ user: { id: "owner" }, authAt: at + 1 });
  mocks.member.mockResolvedValue(null);
  mocks.user.mockResolvedValue(user);
  mocks.current.mockResolvedValue(user);
  mocks.duplicate.mockResolvedValue(null);
  mocks.company.mockResolvedValue({
    id: "company",
    status: "PENDING_VERIFICATION",
    members: [{ id: "member" }],
  });
  mocks.transaction.mockImplementation(async (run) =>
    run({
      user: { findUnique: mocks.current, update: mocks.accept },
      company: { findUnique: mocks.duplicate, create: mocks.company },
      auditLog: { createMany: mocks.audit },
    }),
  );
});
it("explains the information-requested company state in Arabic", async () => {
  mocks.locale = "ar";
  mocks.member.mockResolvedValue({ ...member, company: { ...member.company, status: "INFO_REQUESTED" } });
  const visibleText = (node: ReactNode): string => Array.isArray(node)
    ? node.map(visibleText).join(" ")
    : React.isValidElement<{ children?: ReactNode }>(node)
      ? visibleText(node.props.children)
      : typeof node === "string" ? node : "";
  const text = visibleText(await page());
  expect(text).toContain("يلزم اتخاذ إجراء");
  expect(text).not.toContain("Information needed");
  expect(text).not.toContain("Complete company profile");
});
describe("registration page session cutoff", () => {
  it.each([at - 1, undefined])(
    "refuses revoked or undated members before redirecting to B2B (authAt=%s)",
    async (authAt) => {
      mocks.auth.mockResolvedValue({ user: { id: "owner" }, authAt });
      mocks.member.mockResolvedValue(member);
      await expect(page()).rejects.toThrow("REDIRECT /login?callbackUrl=%2Fb2b%2Fregister");
    },
  );
  it.each(["fresh", "no-cutoff"])("preserves %s member routing", async (kind) => {
    mocks.auth.mockResolvedValue({
      user: { id: "owner" },
      ...(kind === "fresh" ? { authAt: at + 1 } : {}),
    });
    mocks.member.mockResolvedValue({
      ...member,
      user: { ...user, sessionsValidAfter: kind === "fresh" ? cutoff : null },
    });
    await expect(page()).rejects.toThrow("REDIRECT /b2b");
    expect(mocks.member).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          user: { select: expect.objectContaining({ sessionsValidAfter: true }) },
        }),
      }),
    );
  });
  it("keeps the status page available to an unrevoked suspended account", async () => {
    mocks.member.mockResolvedValue({
      ...member,
      user: { ...user, status: "SUSPENDED", sessionsValidAfter: null },
      company: { ...member.company, status: "SUSPENDED" },
    });
    expect(React.isValidElement(await page())).toBe(true);
  });
});
describe("existing-personal-account registration action session cutoff", () => {
  it.each([at - 1, undefined])(
    "refuses revoked or undated sessions before the write (authAt=%s)",
    async (authAt) => {
      const action = findAction(await page());
      expect(action).toBeTypeOf("function");
      mocks.auth.mockResolvedValue({ user: { id: "owner" }, authAt });
      expect(await action!({}, form())).toEqual({ error: "register.existing.error.inactive" });
      expect(mocks.transaction).not.toHaveBeenCalled();
    },
  );
  it("rechecks the cutoff on the action's transactional account read", async () => {
    const action = findAction(await page());
    mocks.current.mockResolvedValue({
      ...user,
      sessionsValidAfter: new Date(cutoff.getTime() + 2000),
    });
    expect(await action!({}, form())).toEqual({ error: "register.existing.error.eligibility" });
    expect(mocks.company).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it.each(["fresh", "no-cutoff"])("preserves %s registration", async (kind) => {
    const action = findAction(await page());
    mocks.auth.mockResolvedValue({
      user: { id: "owner" },
      ...(kind === "fresh" ? { authAt: at + 1 } : {}),
    });
    if (kind === "no-cutoff") {
      mocks.user.mockResolvedValue({ ...user, sessionsValidAfter: null });
      mocks.current.mockResolvedValue({ ...user, sessionsValidAfter: null });
    }
    await expect(action!({}, form())).rejects.toThrow("REDIRECT /b2b/register");
    expect(mocks.company).toHaveBeenCalledOnce();
    expect(mocks.audit).toHaveBeenCalledOnce();
    for (const read of [mocks.user, mocks.current])
      expect(read).toHaveBeenCalledWith(
        expect.objectContaining({ select: expect.objectContaining({ sessionsValidAfter: true }) }),
      );
  });
});

describe("existing-personal-account registration records acceptance", () => {
  it("refuses without the tick and writes nothing", async () => {
    const action = findAction(await page());
    const data = form();
    data.delete("acceptTerms");
    expect(await action!({}, data)).toEqual({
      error: "You must accept the Terms and Privacy Policy",
      fieldErrors: { acceptTerms: "You must accept the Terms and Privacy Policy" },
    });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it("records the accepted version on the signed-in user", async () => {
    const action = findAction(await page());
    await expect(action!({}, form())).rejects.toThrow("REDIRECT /b2b/register");
    expect(mocks.accept).toHaveBeenCalledWith({
      where: { id: "owner" },
      data: { termsVersion: TERMS_VERSION, termsAcceptedAt: expect.any(Date) },
    });
  });
});
