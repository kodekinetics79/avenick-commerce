// @vitest-environment jsdom
import React from "react";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("React", React);
vi.mock("@/components/layout/main-layout", () => ({ MainLayout: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next-intl", () => ({ useLocale: () => "en" }));
vi.mock("@/app/returns/actions", () => ({ createReturnRequest: vi.fn() }));
vi.mock("@/app/quotes/actions", () => ({ submitPersonalRfq: vi.fn() }));

import RegisterPage from "@/app/register/page";
import { AcceptForm } from "@/app/auth/accept-invite/accept-form";
import { ReturnForm } from "@/app/returns/return-form";
import { PersonalRfqForm } from "@/app/quotes/new/personal-rfq-form";
import { TermsAcceptance } from "../terms-acceptance";
import { PrivacyNotice } from "../privacy-notice";

const fetchMock = vi.fn();
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  fetchMock.mockReset().mockResolvedValue({ ok: false, json: async () => ({ success: false, error: "Server says no" }) });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(cleanup);

const box = () => screen.getByRole("checkbox", { name: /Terms of Service/ });
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label, { selector: "input" }), { target: { value } });

describe("the acceptance checkbox", () => {
  it("is unchecked, labelled, toggles from the keyboard, links both documents and submits with the form", async () => {
    const { container } = render(<form><TermsAcceptance locale="en" /></form>);
    expect(box().getAttribute("aria-checked")).toBe("false");
    expect(new FormData(container.querySelector("form")!).get("acceptTerms")).toBeNull();
    box().focus();
    await userEvent.keyboard(" ");
    expect(box().getAttribute("aria-checked")).toBe("true");
    expect(new FormData(container.querySelector("form")!).get("acceptTerms")).toBe("on");
    expect(screen.getByRole("link", { name: "Terms of Service" }).getAttribute("href")).toBe("/terms");
    expect(screen.getByRole("link", { name: "Privacy Policy" }).getAttribute("href")).toBe("/privacy");
  });

  it("tells someone tabbing to either link that it opens a new tab", () => {
    render(<TermsAcceptance locale="en" />);
    for (const name of ["Terms of Service", "Privacy Policy"]) {
      const link = screen.getByRole("link", { name });
      const hint = document.getElementById(link.getAttribute("aria-describedby") ?? "");
      expect(hint?.textContent).toBe("(opens in a new tab)");
    }
  });

  it("announces an error and ties it to the checkbox", () => {
    render(<TermsAcceptance locale="ar" error="خطأ" />);
    const checkbox = screen.getByRole("checkbox", { name: /شروط الخدمة/ });
    expect(screen.getByRole("alert").textContent).toBe("خطأ");
    expect(checkbox.getAttribute("aria-invalid")).toBe("true");
    expect(checkbox.getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
  });
});

describe("personal registration", () => {
  const open = () => {
    render(<RegisterPage />);
    fireEvent.click(screen.getByRole("button", { name: /Personal account/ }));
    type("First name", "Test");
    type("Last name", "Person");
    type("Email address", "a@example.test");
    type(/^Password/, "Password1");
  };
  const submit = () => fireEvent.submit(box().closest("form")!);

  it("does not send anything until the box is ticked", () => {
    open();
    submit();
    expect(screen.getByText("You must accept the Terms and Privacy Policy").getAttribute("role")).toBe("alert");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the acceptance and shows the server's answer as an alert", async () => {
    open();
    fireEvent.click(box());
    submit();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toMatchObject({ acceptTerms: true });
    expect(await screen.findByText("Server says no")).toBeTruthy();
  });
});

describe("invitation acceptance", () => {
  const open = () => {
    render(<AcceptForm locale="en" token="token" companyName="Audit" />);
    fireEvent.change(document.querySelector("#invite-password")!, { target: { value: "Password1" } });
    fireEvent.change(document.querySelector("#invite-confirm")!, { target: { value: "Password1" } });
  };
  const submit = () => fireEvent.submit(box().closest("form")!);

  it("does not send anything until the box is ticked", () => {
    open();
    submit();
    expect(screen.getByText("You must accept the Terms and Privacy Policy")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the acceptance", async () => {
    open();
    fireEvent.click(box());
    submit();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toMatchObject({ acceptTerms: true });
  });
});

describe("privacy notice", () => {
  it.each(["en", "ar"])("links to the privacy policy (%s)", (locale) => {
    const doc = new DOMParser().parseFromString(renderToStaticMarkup(<PrivacyNotice locale={locale} />), "text/html");
    expect(doc.querySelector("a")?.getAttribute("href")).toBe("/privacy");
    expect(doc.body.textContent).toMatch(locale === "ar" ? /سياسة الخصوصية/ : /Privacy Policy/);
  });

  it("is on the return and personal quote forms", () => {
    const returns = renderToStaticMarkup(<ReturnForm locale="en" orders={[]} />);
    const rfq = renderToStaticMarkup(<PersonalRfqForm buyerId="buyer" product={null} sellers={[]} />);
    for (const markup of [returns, rfq]) expect(markup).toContain('href="/privacy"');
  });

  // Server page and translated island: cheaper to pin the source than to mount.
  it.each(["../../../app/support/page.tsx", "../../product/review-form.tsx"])("is on %s", (path) => {
    expect(readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8")).toContain("<PrivacyNotice");
  });
});
