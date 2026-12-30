// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../../messages/en.json";

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "cmsellerdetail0000000001" }), useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("@/components/layout/admin-layout", () => ({ AdminLayout: ({ children }: { children: React.ReactNode }) => children }));
import SellerDetailPage from "../page";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("shows the seller's VAT number to the reviewer", async () => {
  const seller = {
    id: "cmsellerdetail0000000001", businessNameEn: "Acme", crNumber: "CR-1", vatNumber: "100200300400003",
    status: "PENDING_REVIEW", tier: "STANDARD", type: "DISTRIBUTOR", country: "AE", city: "Dubai",
    commissionRate: 8, createdAt: "2026-12-01T00:00:00.000Z", documents: [], user: { email: "a@example.test", firstName: "A", lastName: "B" },
  };
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ success: true, data: seller }) })));
  await act(async () => root.render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC"><SellerDetailPage /></NextIntlClientProvider>,
  ));
  expect(container.textContent).toContain("100200300400003");
});
