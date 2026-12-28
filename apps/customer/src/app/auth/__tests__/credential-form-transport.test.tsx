// @vitest-environment jsdom
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
vi.stubGlobal("React", React);
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
import { ConfirmEmailForm } from "../confirm-email/confirm-form";
import { LoginForm } from "../../login/login-form";
import { ResetForm } from "../reset-password/reset-form";
import { AcceptForm } from "../accept-invite/accept-form";
import { ForgotForm } from "../forgot-password/forgot-form";
it.each([
  ["confirm", <ConfirmEmailForm key="confirm" locale="en" token="local-token" />],
  ["login", <LoginForm key="login" locale="en" />],
  ["reset", <ResetForm key="reset" locale="en" token="local-token" sellerSignInUrl={null} customerSignInHref="/login" forgotHref="/auth/forgot-password" />],
  ["invite", <AcceptForm key="invite" locale="en" token="local-token" companyName="Audit" />],
  ["forgot", <ForgotForm key="forgot" locale="en" expiresIn="30 minutes" returnTo="/account/orders" />],
])("%s uses POST for native submission before hydration so credentials never enter the query string", (_, element) => {
  const document = new DOMParser().parseFromString(renderToStaticMarkup(element as React.ReactElement), "text/html");
  expect(document.querySelector("form")?.method).toBe("post");
  expect(document.querySelector<HTMLButtonElement>("form button[type=submit]")?.disabled).toBe(true);
});
