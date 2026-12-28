import { expect, it, vi } from "vitest";
const create = vi.hoisted(() => vi.fn());
vi.mock("@avenick/database", () => ({ db: {}, createGovernedApprovalPolicy: create, setGovernedApprovalPolicyActive: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/b2b", () => ({ getB2BContext: async () => ({ userId: "admin", companyId: "company", member: { role: "COMPANY_ADMIN" }, company: { country: "AE" } }) }));
vi.mock("@/components/b2b/action-i18n", () => ({ actionT: () => (key: string) => key }));
import { createPolicy } from "./actions";

it.each(["Infinity", "1e309"])("rejects non-finite approval threshold %s before persistence", async (threshold) => {
  create.mockClear();
  const form = new FormData(); form.set("name", "Approval policy"); form.set("threshold", threshold);
  expect(await createPolicy({}, form)).toEqual({ error: "act.policies.needThreshold" });
  expect(create).not.toHaveBeenCalled();
});
