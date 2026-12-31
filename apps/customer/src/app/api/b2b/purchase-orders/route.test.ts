import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ context: vi.fn(), create: vi.fn() }));
vi.mock("@/lib/b2b-server", () => ({ getServerB2BContext: mocks.context, B2B_APPROVER_ROLES: [] }));
vi.mock("@avenick/database", async (original) => ({ ...(await original<typeof import("@avenick/database")>()), createGovernedPurchaseOrder: mocks.create }));
import { POST } from "./route";
const post = (key?: string) => POST(new Request("https://customer.test/api/b2b/purchase-orders", {
  method: "POST", headers: key === undefined ? {} : { "Idempotency-Key": key },
  body: JSON.stringify({ currency: "AED", items: [{ productId: "p1", quantity: 2 }] }),
}));
beforeEach(() => {
  vi.resetAllMocks();
  mocks.context.mockResolvedValue({ companyId: "company", userId: "buyer", company: { country: "AE" }, member: { spendLimit: null } });
  mocks.create.mockResolvedValue({ id: "po1", status: "APPROVED" });
});
it.each([undefined, "", "x".repeat(129)])("rejects missing or invalid key %s", async (key) => {
  expect((await post(key)).status).toBe(400);
});
it("returns a safe 409 for changed intent", async () => {
  mocks.create.mockRejectedValue(new Error("Idempotency-Key was already used for a different request"));
  const response = await post("retry");
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ success: false, error: "Idempotency-Key was already used for a different request" });
});
it("redacts unexpected database errors", async () => {
  mocks.create.mockRejectedValue(new Error("postgres://secret@example.test Prisma SQL failure"));
  const response = await post("retry");
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ success: false, error: "Unable to create purchase order" });
});
// Policies and spend limits are written in the company's currency, so an order
// in any other one would be matched against none of them.
it("refuses a currency other than the company's and creates nothing", async () => {
  mocks.context.mockResolvedValue({ companyId: "company", userId: "buyer", company: { country: "SA" }, member: { spendLimit: 1 } });
  const response = await post("retry");
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ success: false, error: "Purchase orders for this company must be in SAR" });
  expect(mocks.create).not.toHaveBeenCalled();
});
it("creates with a valid key", async () => { expect((await post("retry")).status).toBe(201); });

it.each(["Delivery site not found for this company", 'Product hidden-product-id is not available for B2B purchasing'])
  ("redacts a business refusal while retaining 409: %s", async (message) => {
    mocks.create.mockRejectedValue(new Error(message));
    const response = await post("retry");
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ success: false, error: "Purchase order requirements changed; review the items and delivery site" });
  });
