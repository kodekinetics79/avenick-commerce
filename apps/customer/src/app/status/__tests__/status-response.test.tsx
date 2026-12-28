// @vitest-environment jsdom
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import StatusPage from "../page";
vi.mock("next-intl", () => ({ useLocale: () => "en" }));
beforeEach(() => { vi.stubGlobal("React", React); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it.each([503, 200])("keeps the status page usable when an upstream %s response lacks component health", async (status) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "Unavailable" }), { status })));
  render(<StatusPage />);
  expect(await screen.findByText(/Unable to reach|unreachable|could not|Cannot reach/i)).toBeTruthy();
  expect(screen.getByRole("heading", { level: 1 })).toBeTruthy();
});
