import React, { type ReactNode } from "react";
import { expect, it, vi } from "vitest";

const post = vi.hoisted(() => vi.fn());
vi.stubGlobal("React", React);
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers({ host: "shop.example" }),
}));
vi.mock("@avenick/auth", () => ({ clientIpFrom: () => "127.0.0.1" }));
vi.mock("@/app/api/auth/register/join/route", () => ({ POST: post }));
vi.mock("@avenick/types", async () => import("@avenick/types/schemas"));
vi.mock("@avenick/ui", () => ({ Button: "button", Dateline: "span", Eyebrow: "div", Surface: "section" }));
vi.mock("@avenick/utils/portal-config", () => ({ platformName: () => "Test" }));
vi.mock("@/lib/market-context", () => ({ SUPPORTED_COUNTRIES: [] }));
vi.mock("@/lib/backend", () => ({ backendUrl: () => "https://shop.example/api", requestBaseUrl: vi.fn() }));
vi.mock("@/components/layout/main-layout", () => ({ MainLayout: "main" }));
vi.mock("@/components/b2b/controls", () => ({ SelectField: "select", TextField: "input" }));
vi.mock("@/components/b2b/validated-form", () => ({ ValidatedForm: "validated-form" }));
vi.mock("@/components/legal/terms-acceptance", () => ({ TermsAcceptance: "terms-acceptance" }));
vi.mock("@/components/b2b/i18n", () => ({ getB2B: async () => ({ t: (key: string) => key, locale: "en" }), b2bMetadata: vi.fn() }));
vi.mock("@/components/b2b/messages", () => ({ b2bT: () => (key: string) => key }));
import Page from "./page";

type Element = React.ReactElement<{ children?: ReactNode; action?: (s: object, f: FormData) => Promise<object> }>;
function find(node: ReactNode, type: string): Element | undefined {
  if (Array.isArray(node)) return node.map((child) => find(child, type)).find(Boolean);
  if (!React.isValidElement<{ children?: ReactNode }>(node)) return;
  return node.type === type ? (node as Element) : find(node.props.children, type);
}

it("asks for acceptance and forwards it only when it was given", async () => {
  const page = await Page();
  expect(find(page, "terms-acceptance")).toBeTruthy();
  const action = find(page, "validated-form")!.props.action!;

  expect(await action({}, new FormData())).toMatchObject({
    error: "You must accept the Terms and Privacy Policy",
    fieldErrors: { acceptTerms: "You must accept the Terms and Privacy Policy" },
  });
  expect(post).not.toHaveBeenCalled();

  post.mockResolvedValue(Response.json({ success: true, message: "sent" }));
  const form = new FormData();
  form.set("acceptTerms", "on");
  expect(await action({}, form)).toEqual({ ok: true, message: "sent" });
  expect(await post.mock.calls[0]![0].json()).toMatchObject({ acceptTerms: true });
});
