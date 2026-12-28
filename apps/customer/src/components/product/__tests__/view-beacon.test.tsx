// @vitest-environment jsdom
import React from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ViewBeacon } from "../view-beacon";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
it("records the next product after client navigation without duplicating strict-mode effects", () => {
  const sendBeacon = vi.fn(() => true);
  vi.stubGlobal("navigator", { sendBeacon });
  const view = render(<React.StrictMode><ViewBeacon productId="first" /></React.StrictMode>);
  expect(sendBeacon).toHaveBeenCalledTimes(1);
  view.rerender(<React.StrictMode><ViewBeacon productId="second" /></React.StrictMode>);
  expect(sendBeacon).toHaveBeenCalledTimes(2);
  view.rerender(<React.StrictMode><ViewBeacon productId="second" /></React.StrictMode>);
  expect(sendBeacon).toHaveBeenCalledTimes(2);
});
it("uses the keepalive fallback if the browser refuses to queue a beacon", () => {
  vi.stubGlobal("navigator", { sendBeacon: () => false });
  const fetch = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal("fetch", fetch);
  render(<ViewBeacon productId="first" />);
  expect(fetch).toHaveBeenCalledWith("/api/signals/view", expect.objectContaining({ body: '{"productId":"first"}', keepalive: true }));
});
