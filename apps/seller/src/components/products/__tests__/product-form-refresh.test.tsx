// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import type { ProductFormValues } from "../product-form";

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  create: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }) }));
vi.mock("@/app/products/actions", () => ({
  createProduct: mocks.create,
  updateProduct: mocks.update,
}));
vi.mock("@/components/toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@avenick/utils/browser-upload-policy", () => ({ UPLOAD_POLICIES: { "product-image": { mediaTypesByExtension: { png: "image/png" }, maxBytes: 1024 } }, browserDirectUploadsEnabled: () => false }));

import { ProductForm, type ProductFormProps } from "../product-form";
import { productFormSnapshotKey } from "../product-form-state";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  mocks.update.mockResolvedValue({ ok: false, error: "captured" });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const initial: ProductFormValues = {
  sku: "PUMP-1",
  nameEn: "Original product",
  nameAr: "منتج",
  descriptionEn: "",
  descriptionAr: "",
  categoryId: "category-1",
  brandId: "",
  origin: "",
  isB2CEnabled: false,
  isB2BEnabled: true,
  moq: "1",
  tags: "",
  stockQty: "10",
  images: [],
  prices: [{ id: "price-1", type: "B2B", currency: "SAR", price: "100", minQty: "1", maxQty: "", storedVatRate: "15" }],
};

function props(version: string, nameEn: string): ProductFormProps {
  return {
    mode: "edit",
    productId: "cm123456789012345678901234",
    updatedAtAsLoaded: version,
    initial: { ...initial, nameEn },
    categories: [{ value: "category-1", label: "Industrial" }],
    brands: [],
    vatTable: [{ country: "SA", currency: "SAR", rate: 15 }],
    canManagePricing: true,
    canManageInventory: true,
    uploadsEnabled: false,
    currentStatus: "DRAFT",
    reservedQty: 0,
    stockIsSplit: false,
  };
}

async function render(p: ProductFormProps) {
  await act(async () =>
    root.render(
      <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
        <ProductForm key={productFormSnapshotKey(p.updatedAtAsLoaded!, p.initial.stockQty)} {...p} />
      </NextIntlClientProvider>,
    ),
  );
}

it("discards the old draft and submits the refreshed values with their matching version", async () => {
  await render(props("2026-12-26T11:00:00.000Z", "Original product"));
  const originalName = [...host.querySelectorAll("input")].find((input) => (input as HTMLInputElement).value === "Original product") as HTMLInputElement | undefined;
  expect(originalName).toBeDefined();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(originalName!, "Unsaved local edit");
    originalName!.dispatchEvent(new Event("input", { bubbles: true }));
  });

  await render(props("2026-12-26T12:00:00.000Z", "Other editor committed"));
  expect([...host.querySelectorAll("input")].some((input) => (input as HTMLInputElement).value === "Other editor committed")).toBe(true);
  expect(host.textContent).not.toContain("Unsaved local edit");

  // The draft status hides the direct save button on the final step, so move
  // the refreshed draft to that step before pressing the visible draft action.
  await act(async () => ([...host.querySelectorAll("button")].find((button) => button.textContent?.trim() === en.sellerCatalog.form.bar.next) as HTMLButtonElement).click());
  await act(async () => ([...host.querySelectorAll("button")].find((button) => button.textContent?.trim() === en.sellerCatalog.form.bar.next) as HTMLButtonElement).click());
  await act(async () => ([...host.querySelectorAll("button")].find((button) => button.textContent?.trim() === en.sellerCatalog.form.bar.next) as HTMLButtonElement).click());
  await act(async () => ([...host.querySelectorAll("button")].find((button) => button.textContent?.trim() === en.sellerCatalog.form.bar.next) as HTMLButtonElement).click());
  await act(async () => ([...host.querySelectorAll("button")].find((button) => button.textContent?.trim() === en.sellerCatalog.form.bar.next) as HTMLButtonElement).click());
  const save = [...host.querySelectorAll("button")].find((button) => button.textContent?.trim() === en.sellerCatalog.form.bar.saveAsDraft);
  expect(save).toBeDefined();
  await act(async () => save!.click());
  expect(mocks.update).toHaveBeenCalledWith(
    "cm123456789012345678901234",
    expect.objectContaining({
      nameEn: "Other editor committed",
      updatedAtAsLoaded: "2026-12-26T12:00:00.000Z",
    }),
    "SAVE_DRAFT",
  );
});
