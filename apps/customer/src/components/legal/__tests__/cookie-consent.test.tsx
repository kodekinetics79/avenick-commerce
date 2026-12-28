// @vitest-environment jsdom

import * as React from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CONSENT_KEY } from "../consent-preferences";
import { CookieConsent, CookieSettingsButton } from "../cookie-consent";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={String(href)} {...props}>{children}</a>
  ),
}));

vi.mock("@avenick/ui", () => ({
  Button: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button {...props} />,
}));

beforeEach(() => {
  localStorage.clear();
  document.documentElement.lang = "en";
});

afterEach(cleanup);

describe("cookie consent", () => {
  it("is an in-flow nonmodal region whose controls stay in ordinary keyboard order", async () => {
    const user = userEvent.setup();
    render(<CookieConsent />);

    const region = await screen.findByRole("region", { name: /Choose how this browser remembers/ });
    expect(region.className).not.toMatch(/(?:^|\s)(?:fixed|sticky|absolute)(?:\s|$)/);
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("link", { name: "Cookie policy" }));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Essential only" }));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Allow preferences" }));
  });

  it("records the choice and removes the in-flow notice", async () => {
    const user = userEvent.setup();
    render(<CookieConsent />);
    await user.click(await screen.findByRole("button", { name: "Essential only" }));

    await waitFor(() => expect(screen.queryByRole("region")).toBeNull());
    expect(JSON.parse(localStorage.getItem(CONSENT_KEY) ?? "null")).toMatchObject({
      choice: "essential",
    });
  });

  it("places the in-flow notice before routed page content", () => {
    const layout = readFileSync(resolve(__dirname, "../../../app/layout.tsx"), "utf8");
    expect(layout.indexOf("<CookieConsent />")).toBeLessThan(
      layout.indexOf("<AuthProvider>{children}</AuthProvider>"),
    );
  });
});

it("focuses the reopened choices without taking focus on the initial notice", async () => {
  const user = userEvent.setup();
  render(<><CookieConsent /><CookieSettingsButton /></>);
  const title = await screen.findByRole("heading", { name: /Choose how this browser remembers/ });
  expect(document.activeElement).not.toBe(title);
  await user.click(screen.getByRole("button", { name: "Essential only" }));
  await user.click(screen.getByRole("button", { name: "Change cookie choices" }));
  expect(document.activeElement).toBe(await screen.findByRole("heading", { name: /Choose how this browser remembers/ }));
  await user.click(screen.getByRole("button", { name: "Allow preferences" }));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Change cookie choices" }));
});
