import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ backend: vi.fn(), locale: "en" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: mocks.locale }) }) }));
vi.mock("@/lib/backend", () => ({ cookieHeaderFromStore: () => "", fetchBackendJsonWithCookies: mocks.backend }));
import { createReturnRequest } from "./actions";
beforeEach(() => { vi.clearAllMocks(); });
it.each([
  ["en", "The selected quantity is no longer available to return. Refresh and select the remaining units."],
  ["ar", "الكمية المحددة لم تعد متاحة للإرجاع. حدّث الصفحة واختر من الكمية المتبقية."],
])("explains a stale return quantity in %s", async (locale, expected) => {
  mocks.locale = locale;
  mocks.backend.mockRejectedValue(new Error("The selected quantity is no longer available to return. Refresh and select the remaining units."));
  const data = new FormData();
  data.set("orderId", "order"); data.set("reason", "Damaged"); data.append("orderItemId", "item"); data.set("quantity:item", "4");
  expect(await createReturnRequest({}, data)).toEqual({ error: expected });
});
