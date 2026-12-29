// @vitest-environment jsdom
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
vi.stubGlobal("React", React);
// jsdom has no ResizeObserver; the terms checkbox measures itself inside a form.
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("@/components/layout/main-layout", () => ({ MainLayout: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next-intl", () => ({ useLocale: () => "en" }));
import RegisterPage from "../page";
afterEach(cleanup);
it("keeps the account chooser disabled until it can open the registration form", () => {
  const doc = new DOMParser().parseFromString(renderToStaticMarkup(<RegisterPage />), "text/html");
  expect(doc.querySelector<HTMLButtonElement>('button[type="button"]')?.disabled).toBe(true);
});
it("submits a mounted registration form with POST instead of exposing a password in the URL", () => {
  render(<RegisterPage />);
  fireEvent.click(screen.getByRole("button", { name: /Personal account/ }));
  expect(screen.getByLabelText("Email address").closest("form")?.method).toBe("post");
});
