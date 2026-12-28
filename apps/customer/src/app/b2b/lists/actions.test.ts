import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ create: vi.fn(), product: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT ${url}`); } }));
vi.mock("@/lib/b2b", () => ({ getB2BContext: async () => ({ companyId: "company", userId: "buyer", company: { country: "AE" } }) }));
vi.mock("@avenick/database", () => ({ db: {
  requisitionList: { findUnique: async () => ({ id: "list", companyId: "company" }) },
  product: { findUnique: mocks.product }, requisitionListItem: { create: mocks.create },
} }));
vi.mock("@/components/b2b/action-i18n", () => ({ actionT: () => (key: string) => key }));
import { addItem } from "./actions";

beforeEach(() => { vi.clearAllMocks(); mocks.product.mockResolvedValue(null); });

it.each(["", "0", "-1", "1.5", "Infinity", "NaN", "100001"])("refuses invalid requisition quantity %s before persistence", async (qty) => {
  const form = new FormData(); form.set("sku", "PUMP"); form.set("qty", qty);
  await expect(addItem("list", form)).rejects.toThrow("REDIRECT /b2b/lists?listError=listQuantity");
  expect(mocks.create).not.toHaveBeenCalled();
});

it("retains a valid free-text line and its exact whole quantity", async () => {
  const form = new FormData(); form.set("sku", "PUMP"); form.set("qty", "12");
  await expect(addItem("list", form)).rejects.toThrow("listDone=listFreeText");
  expect(mocks.create).toHaveBeenCalledWith({ data: { listId: "list", productId: null, sku: "PUMP", nameEn: "PUMP", qty: 12, unitPrice: null } });
});
