// @vitest-environment jsdom
import * as React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
vi.mock("@avenick/database", () => ({ db: {
  purchaseOrder: { findMany: async () => [] }, companyMember: { findMany: async () => [] },
} }));
vi.mock("@/lib/b2b", () => ({ getB2BContext: async () => ({ companyId: "company", company: { nameEn: "Company", country: "AE" } }) }));
vi.mock("@/components/b2b/i18n", () => ({ getB2BT: async () => (key: string) => key }));
vi.mock("@/components/b2b/b2b-shell", () => ({ B2BShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
import Page from "./page";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("keeps explanatory metric text inside description-list definitions", async () => {
  vi.stubGlobal("React", React);
  const { container } = render(await Page());
  const groups = [...container.querySelectorAll("dl > div")];
  expect(groups).toHaveLength(2);
  for (const group of groups) {
    expect([...group.children].every((child) => ["DT", "DD"].includes(child.tagName))).toBe(true);
  }
});
