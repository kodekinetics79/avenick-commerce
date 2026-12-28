// @vitest-environment jsdom
import React from "react";
import { render, fireEvent } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
vi.stubGlobal("React", React);
vi.mock("./actions", () => ({ createReturnRequest: vi.fn() }));
import { ReturnForm } from "./return-form";
it("disables order selection before hydration so selected lines cannot be lost", () => {
  const doc = new DOMParser().parseFromString(renderToStaticMarkup(<ReturnForm locale="en" orders={[]} />), "text/html");
  expect(doc.querySelector<HTMLSelectElement>("#return-order")?.disabled).toBe(true);
});

it("uses Arabic item names for selected return lines and quantity labels", () => {
  const { container } = render(<ReturnForm locale="ar" orders={[{ id: "order", orderNumber: "AUDIT", currency: "AED", total: 105, createdAt: "2026-12-28", summary: "ملخص الطلب", items: [{ id: "item", nameEn: "Audit valve", nameAr: "صمام تجريبي", quantity: 5, total: 105 }] }]} />);
  fireEvent.change(container.querySelector("#return-order")!, { target: { value: "order" } });
  expect(container.textContent).toContain("صمام تجريبي");
  expect(container.querySelector('input[type="number"]')?.getAttribute("aria-label")).toContain("صمام تجريبي");
});
