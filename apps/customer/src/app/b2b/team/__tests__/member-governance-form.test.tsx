// @vitest-environment jsdom
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

/**
 * `updateMember` existed with no screen that called it, so a role or a spend
 * limit could not be changed at all — and approving a join request leaves the
 * newcomer with no limit.
 */
const mocks = vi.hoisted(() => ({
  role: "COMPANY_ADMIN",
  // Stands in for the server action so the test can see which member each form is bound to.
  updateMember: { bind: vi.fn((_thisArg: null, _memberId: string) => () => {}) },
}));

vi.stubGlobal("React", React);
vi.mock("next/link", () => ({ default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
vi.mock("@/lib/b2b", () => ({
  getB2BContext: async () => ({
    userId: "user-admin",
    companyId: "company-1",
    company: { nameEn: "Ostora Trading", country: "SA" },
    member: { role: mocks.role },
  }),
}));
vi.mock("@/components/b2b/i18n", () => ({
  getB2B: async () => ({ t: (key: string) => key, f: { date: () => "date", relative: () => "ago" }, locale: "en" }),
  b2bMetadata: async () => ({}),
}));
vi.mock("@/components/b2b/b2b-shell", () => ({ B2BShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/b2b/money", () => ({ Money: () => <span /> }));
vi.mock("@/components/b2b/validated-form", () => ({ ValidatedForm: ({ children }: { children: React.ReactNode }) => <form>{children}</form> }));
vi.mock("../actions", () => ({
  approveJoinRequest: vi.fn(),
  inviteMember: vi.fn(),
  rejectJoinRequest: vi.fn(),
  resendInvite: vi.fn(),
  setMemberActive: vi.fn(),
  updateMember: mocks.updateMember,
}));
vi.mock("@avenick/database", () => {
  const member = (id: string, userId: string, role: string, spendLimit: number | null) => ({
    id,
    userId,
    role,
    spendLimit,
    isActive: true,
    department: null,
    joinedAt: new Date("2026-01-01T00:00:00Z"),
    user: { firstName: "Member", lastName: id, email: `${id}@example.test`, status: "ACTIVE" },
  });
  return {
    db: {
      companyMember: {
        findMany: async () => [
          member("member-admin", "user-admin", "COMPANY_ADMIN", null),
          member("member-buyer", "user-buyer", "COMPANY_APPROVER", 500),
        ],
      },
      companyJoinRequest: { findMany: async () => [] },
    },
  };
});

import B2BTeamPage from "../page";

async function render() {
  const html = renderToStaticMarkup(await B2BTeamPage({}));
  return new DOMParser().parseFromString(html, "text/html");
}
/** The member-row editors: a role and a limit, and no name or address. */
const editors = (document: Document) =>
  [...document.querySelectorAll("form")].filter(
    (form) => form.querySelector("select[name=role]") && form.querySelector("input[name=spendLimit]") && !form.querySelector("input[name=email]"),
  );

beforeEach(() => {
  mocks.role = "COMPANY_ADMIN";
});

it("lets an admin change a colleague's role and spend limit, pre-filled with what they have", async () => {
  const { bind } = mocks.updateMember;
  const document = await render();
  const forms = editors(document);

  expect(forms.length).toBeGreaterThan(0);
  for (const form of forms) {
    expect(form.querySelector<HTMLSelectElement>("select[name=role]")!.value).toBe("COMPANY_APPROVER");
    expect(form.querySelector<HTMLInputElement>("input[name=spendLimit]")!.getAttribute("value")).toBe("500");
    expect(form.querySelector("button[type=submit]")).not.toBeNull();
  }
  // Only the colleague's row: nobody edits their own authority from here.
  expect(bind.mock.calls.every(([, memberId]) => memberId === "member-buyer")).toBe(true);
  expect(bind).toHaveBeenCalledWith(null, "member-buyer");
  const ids = [...document.querySelectorAll("[id]")].map((element) => element.id);
  expect(new Set(ids).size).toBe(ids.length);
});

it("shows no editor to a member who is not an admin", async () => {
  mocks.role = "COMPANY_BUYER";
  expect(editors(await render())).toHaveLength(0);
});
