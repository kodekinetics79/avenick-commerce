// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FloatingPanel } from "../floating-panel";
const locale = vi.hoisted(() => ({ value: "en" }));
vi.mock("next-intl", () => ({ useLocale: () => locale.value }));
beforeEach(() => { sessionStorage.clear(); locale.value = "en"; });
afterEach(cleanup);
it("keeps action buttons separate from the keyboard drag control", () => {
  render(<FloatingPanel panelKey="test" label="Products" playing onTogglePlay={() => {}}>Product</FloatingPanel>);
  const pause = screen.getByRole("button", { name: "Pause" });
  const before = sessionStorage.getItem("avenick-float-test-point");
  fireEvent.keyDown(pause, { key: "ArrowLeft" });
  expect(sessionStorage.getItem("avenick-float-test-point")).toBe(before);
  expect(pause.parentElement?.closest('[role="button"]')).toBeNull();
  fireEvent.keyDown(screen.getByRole("button", { name: /Press arrow keys/ }), { key: "ArrowLeft" });
  expect(sessionStorage.getItem("avenick-float-test-point")).not.toBe(before);
});

it("localizes promo controls for Arabic readers", () => {
  locale.value = "ar";
  render(<FloatingPanel panelKey="test" label="منتجات" playing onTogglePlay={() => {}} onClose={() => {}}>منتج</FloatingPanel>);
  expect(screen.getByRole("button", { name: "إيقاف مؤقت" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "إغلاق اللوحة" })).toBeTruthy();
});
