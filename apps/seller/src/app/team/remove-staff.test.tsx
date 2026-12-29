// @vitest-environment jsdom
/** Removing a team member: asked first, the outcome stays on screen, and the keyboard is never dropped. */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import en from "../../../messages/en.json";

const state = vi.hoisted(() => ({ staff: [] as unknown[] }));
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  return {
    getTranslations: async (namespace: "sellerRelations") => createTranslator({ locale: "en", messages: en, namespace }),
  };
});
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  requireSellerSession: async () => ({
    seller: { id: "s1", businessNameEn: "Own Co", tier: "STANDARD" }, membership: { permissions: ["*"] }, userId: "u1", userRole: "SELLER_OWNER",
  }),
}));
vi.mock("@/components/layout/seller-layout", () => ({
  SellerLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@avenick/database", () => ({ SELLER_STAFF_PERMISSIONS: ["dashboard.view"], listSellerStaff: async () => state.staff }));
vi.mock("./actions", () => ({ inviteStaffAction: vi.fn(), removeStaffAction: vi.fn() }));

import { removeStaffAction } from "./actions";
import TeamPage from "./page";

const member = { membershipId: "m1", name: "Sam Lee", title: null, email: "sam@example.test", permissions: ["dashboard.view"], state: "ACTIVE" };
let container: HTMLDivElement;
let root: Root;

/** Renders the page as the server sends it; calling it again is the refresh after an action. */
async function show() {
  const page = await TeamPage();
  await act(async () => root.render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">{page}</NextIntlClientProvider>,
  ));
}
const button = (label: string) => [...container.querySelectorAll("button")]
  .find((element) => (element.getAttribute("aria-label") ?? element.textContent?.trim()) === label)!;
const press = (label: string) => act(async () => button(label).click());
const status = () => [...container.querySelectorAll('[role="status"]')].find((element) => element.textContent === "Access removed.");
const copy = en.sellerRelations.team;

beforeEach(async () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(removeStaffAction).mockReset().mockResolvedValue({ ok: true, message: "Access removed." });
  state.staff = [member];
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await show();
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("asks before removing, naming the person", async () => {
  await press("Remove Sam Lee");

  expect(removeStaffAction).not.toHaveBeenCalled();
  // The body holds the question too, so the focused element has to be the question itself.
  expect(document.activeElement?.getAttribute("role")).toBe("group");
  expect(document.activeElement?.textContent).toContain("Remove Sam Lee?");
});

it("puts the keyboard back on Remove when the question is cancelled", async () => {
  await press("Remove Sam Lee");
  await press(copy.cancel);

  expect(removeStaffAction).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(button("Remove Sam Lee"));
});

it.each([
  ["marked removed", [{ ...member, state: "REMOVED" }]],
  ["gone from the list", []],
])("keeps the confirmation on screen and focused once the person is %s", async (_case, after) => {
  await press("Remove Sam Lee");
  await press(copy.confirmRemoval);
  state.staff = after;
  await show();

  expect(vi.mocked(removeStaffAction).mock.calls[0]![1].get("membershipId")).toBe("m1");
  expect(button("Remove Sam Lee")).toBeUndefined();
  expect(status()).toBeDefined();
  expect(document.activeElement).toBe(status());
});

it("reports a refused removal beside the button and leaves the keyboard there", async () => {
  vi.mocked(removeStaffAction).mockResolvedValue({ error: "That person is not on your team." });
  await press("Remove Sam Lee");
  await press(copy.confirmRemoval);

  expect(container.querySelector('[role="alert"]')?.textContent).toBe("That person is not on your team.");
  expect(document.activeElement).toBe(button("Remove Sam Lee"));
});
