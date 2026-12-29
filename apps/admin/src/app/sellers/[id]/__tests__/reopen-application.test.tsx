// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ar from "../../../../../messages/ar.json";
import { ReopenApplication } from "../reopen-application";

const copy = ar.adminReview.reopen;
let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root.render(
    <NextIntlClientProvider locale="ar" messages={ar} timeZone="UTC"><ReopenApplication sellerId="s1" /></NextIntlClientProvider>,
  ));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const field = () => container.querySelector("textarea")!;
const submit = () => act(async () => {
  container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
});
const answer = (status: number, body: object) =>
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status, json: async () => body })));
const reason = () => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), "Documents resent");
  field().dispatchEvent(new Event("input", { bubbles: true }));
});

it.each([
  [409, { success: false, code: "NOT_REJECTED", error: "This application is no longer rejected" }, copy.noLongerRejected],
  [500, { success: false, error: "Failed" }, copy.notRecorded],
])("says a %s refusal in the admin's language", async (status, body, message) => {
  answer(status, body);
  await reason();
  await submit();

  const alert = container.querySelector('[role="alert"]')!.textContent!;
  expect(message).toBeTruthy();
  expect(alert).toContain(message);
  expect(alert).not.toContain(body.error);
});

const describedBy = () => document.getElementById(field().getAttribute("aria-describedby") ?? "")?.textContent;

it("ties the hint to the reason field and marks it required", () => {
  expect(field().getAttribute("aria-required")).toBe("true");
  expect(describedBy()).toBe(copy.reasonHint);
});

it("reports a missing reason on the field itself and moves the keyboard there", async () => {
  await submit();

  expect(field().getAttribute("aria-invalid")).toBe("true");
  expect(describedBy()).toBe(copy.reasonRequired);
  expect(document.activeElement).toBe(field());

  await reason();
  expect(field().getAttribute("aria-invalid")).toBeNull();
  expect(describedBy()).toBe(copy.reasonHint);
});
