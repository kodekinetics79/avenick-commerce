import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ reopen: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentAdmin: async () => ({ userId: "admin" }) }));
vi.mock("@avenick/database", () => ({
  SellerNotRejectedError: class extends Error { currentStatus = "APPROVED"; },
  reopenSellerApplication: mocks.reopen,
}));
vi.mock("@avenick/observability", () => ({ log: { error: vi.fn() } }));
vi.mock("@avenick/auth/rate-limit", () => ({ readJsonBodyResult: async () => ({ ok: true, data: { reason: "Documents resent" } }) }));

import { SellerNotRejectedError } from "@avenick/database";
import { PUT } from "./route";

it("codes the refusal for an application that is no longer rejected, so the console can translate it", async () => {
  mocks.reopen.mockRejectedValue(new (SellerNotRejectedError as unknown as new () => Error)());

  const response = await PUT({} as never, { params: Promise.resolve({ id: "cseller00000000000000001" }) });

  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ success: false, code: "NOT_REJECTED", currentStatus: "APPROVED" });
});
