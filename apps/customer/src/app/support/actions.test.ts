import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ fetch: vi.fn(), locale: "en" }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: mocks.locale }), getAll: () => [] }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/backend", () => ({ cookieHeaderFromStore: () => "", fetchBackendJsonWithCookies: mocks.fetch }));
import { createTicket } from "./actions";
import { createReturnRequest } from "../returns/actions";

beforeEach(() => { vi.clearAllMocks(); mocks.locale = "en"; });
it.each([["en", "support"], ["ar", "support"], ["en", "return"], ["ar", "return"]])("sanitizes unexpected %s %s action failures", async (locale, action) => {
  mocks.locale = locale;
  mocks.fetch.mockRejectedValue(new Error("Prisma connection failed: postgresql://private-user:secret@internal/db"));
  const ticket = new FormData();
  ticket.set("subject", "Help"); ticket.set("description", "A damaged delivery");
  const returns = new FormData();
  returns.set("orderId", "order"); returns.set("reason", "Damaged");
  returns.append("orderItemId", "item"); returns.set("quantity:item", "1");
  if (action === "support") expect(await createTicket({}, ticket)).toEqual({ error: locale === "ar" ? "تعذّر إرسال التذكرة." : "Failed to submit ticket." });
  else expect(await createReturnRequest({}, returns)).toEqual({ error: locale === "ar" ? "تعذّر إرسال طلب الإرجاع." : "Failed to submit return request." });
});
