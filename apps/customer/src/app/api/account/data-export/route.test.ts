import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), exportUserData: vi.fn() }));
vi.mock("@/lib/auth-instance", () => ({ auth: mocks.auth }));
vi.mock("@/lib/durable-session", () => ({ hasDurableCustomerSession: async () => true }));
vi.mock("@avenick/database", () => ({ exportUserData: mocks.exportUserData }));

import { GET } from "./route";

describe("data export rate limit", () => {
  beforeEach(() => {
    mocks.exportUserData.mockReset().mockResolvedValue({ subjectId: "x" });
  });

  it("answers 429 with Retry-After once one account has used its allowance, without running the export", async () => {
    mocks.auth.mockResolvedValue({ user: { id: "heavy" } });
    for (let i = 0; i < 5; i += 1) expect((await GET()).status).toBe(200);
    const refused = await GET();
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(mocks.exportUserData).toHaveBeenCalledTimes(5);

    mocks.auth.mockResolvedValue({ user: { id: "someone-else" } });
    expect((await GET()).status).toBe(200);
  });
});
