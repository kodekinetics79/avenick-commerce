import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import en from "../../../messages/en.json";
import ar from "../../../messages/ar.json";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), locale: "en" }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: mocks.locale }), getAll: () => [] }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/backend", () => ({ cookieHeaderFromStore: () => "", fetchBackendJsonWithCookies: mocks.fetch }));
vi.mock("@/lib/auth-instance", () => ({ auth: async () => ({ user: { id: "buyer" } }) }));
vi.mock("@/components/layout/main-layout", () => ({ MainLayout: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/components/b2b/validated-form", () => ({ ValidatedForm: ({ children }: { children: React.ReactNode }) => <form>{children}</form> }));
vi.mock("@/components/legal/privacy-notice", () => ({ PrivacyNotice: () => null }));

import SupportPage from "./page";
import { createTicket } from "./actions";

const messages = { en, ar } as const;
const ticket = (id: string, visibility: string) => ({ id, ticketNumber: id, subject: id, category: "ORDER", status: "OPEN", description: "d", createdAt: "2026-12-01T00:00:00Z", replies: [], visibility });

beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal("React", React); mocks.locale = "en"; });
afterEach(() => vi.unstubAllGlobals());

it.each(["en", "ar"] as const)("tells the buyer in %s who can read the form and each ticket", async (locale) => {
  mocks.locale = locale;
  mocks.fetch.mockResolvedValue([ticket("shared", "SUPPLIER"), ticket("private", "PLATFORM_ONLY"), ticket("own", "OWN_ORGANISATION")]);
  const html = renderToStaticMarkup(await SupportPage()).replaceAll("&#x27;", "'");
  const copy = messages[locale].supportVisibility;
  expect(html).toContain(copy.formNote);
  expect(html.split(copy.supplier)).toHaveLength(2);
  expect(html.split(copy.platformOnly)).toHaveLength(2);
});

it.each([
  ["en", "SUPPLIER", "submittedSupplier"],
  ["ar", "MULTIPLE_SUPPLIERS", "submittedMultiple"],
  ["en", "PLATFORM_ONLY", "submittedPlatform"],
] as const)("confirms a %s submission that is %s", async (locale, visibility, key) => {
  mocks.locale = locale;
  mocks.fetch.mockResolvedValue({ visibility });
  const form = new FormData();
  form.set("subject", "Help");
  form.set("description", "A damaged delivery");
  expect(await createTicket({}, form)).toEqual({ ok: true, message: messages[locale].supportVisibility[key] });
});
