// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ar from "../../../messages/ar.json";
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
import SellerError from "../error";
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("renders a translated Seller recovery boundary through the permitted landing route", async () => {
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <NextIntlClientProvider locale="ar" messages={ar} timeZone="UTC">
        <SellerError
          error={Object.assign(new Error("private"), { digest: "REF-1" })}
          reset={() => {}}
        />
      </NextIntlClientProvider>,
    ),
  );
  expect(host.textContent).toContain(ar.sellerRelations.routeError.headline);
  expect(host.textContent).toContain("REF-1");
  expect(host.querySelector('a[href="/"]')).not.toBeNull();
  expect(host.querySelector('a[href="/dashboard"]')).toBeNull();
  expect(host.textContent).not.toMatch(/Unexpected error|Back to your dashboard/);
  await act(async () => root.unmount());
});
