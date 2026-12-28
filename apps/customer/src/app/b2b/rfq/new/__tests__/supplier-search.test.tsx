// @vitest-environment jsdom
import * as React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SupplierSelector } from "../supplier-selector";

vi.mock("@/components/b2b/use-b2b-t", () => ({ useB2BT: () => (key: string) => key }));
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it("keeps the current search pending and ignores an older response after the query changes", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("React", React);
  const replies: Array<(value: unknown) => void> = [];
  vi.stubGlobal("fetch", vi.fn(() => new Promise((resolve) => replies.push(resolve))));
  render(<SupplierSelector selected={[]} onChange={vi.fn()} allowSingleSupplier />);
  const search = screen.getByRole("textbox");
  fireEvent.change(search, { target: { value: "Alpha" } });
  await act(() => vi.advanceTimersByTimeAsync(250));
  fireEvent.change(search, { target: { value: "Beta" } });
  await act(() => vi.advanceTimersByTimeAsync(250));
  const response = (name: string) => ({ ok: true, json: async () => ({ success: true, data: { suppliers: [
    { id: name, businessNameEn: name, businessNameAr: null, city: "Dubai", country: "AE", tier: "STANDARD", verification: null },
  ] } }) });
  await act(async () => { replies[0]!(response("Alpha supplier")); });
  expect(screen.queryByText("Alpha supplier")).toBeNull();
  expect(screen.getByRole("status").textContent).toBe("newRfq.suppliers.searching");
  await act(async () => { replies[1]!(response("Beta supplier")); });
  expect(screen.getByText("Beta supplier")).toBeTruthy();
  expect(screen.queryByRole("status")).toBeNull();
  fireEvent.change(search, { target: { value: "Gamma" } });
  expect(screen.queryByText("Beta supplier")).toBeNull();
  expect(screen.queryByText("newRfq.suppliers.noResults")).toBeNull();
  expect(screen.getByRole("status")).toBeTruthy();
});
