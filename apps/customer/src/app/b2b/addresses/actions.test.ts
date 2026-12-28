import { expect, it, vi } from "vitest";

const create = vi.hoisted(() => vi.fn());
vi.mock("@avenick/database", () => ({ db: { address: { count: async () => 0, create } } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/b2b", () => ({ getB2BContext: async () => ({ companyId: "company", member: { role: "COMPANY_ADMIN" } }) }));
vi.mock("@/components/b2b/action-i18n", () => ({ actionT: async () => (key: string) => key }));
import { createAddress } from "./actions";

it("rejects unsupported country rather than silently changing the delivery country", async () => {
  const form = new FormData();
  for (const [key, value] of Object.entries({ label: "Site", line1: "17 Road", city: "City", country: "ZZ" })) form.set(key, value);
  expect(await createAddress({}, form)).toEqual({ error: "act.sites.countryInvalid" });
  expect(create).not.toHaveBeenCalled();
});
