import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const expire = vi.hoisted(() => vi.fn());
vi.mock("@avenick/database", () => ({ expireUnpaidBankTransferOrders: expire }));
vi.mock("@avenick/observability", () => ({ log: { error: vi.fn(), info: vi.fn() } }));

import { GET } from "../route";

const call = (authorization?: string) =>
  GET(new Request("https://admin.example.test/api/cron/expire-bank-transfers", {
    headers: authorization ? { authorization } : {},
  }));

describe("bank transfer expiry cron", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    expire.mockResolvedValue({ expired: ["AV-1"], failed: [], releasedUnits: 3 });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("refuses every request while CRON_SECRET is unset", async () => {
    vi.stubEnv("CRON_SECRET", "");
    for (const header of [undefined, "Bearer ", "Bearer undefined", "Bearer anything"]) {
      expect((await call(header)).status).toBe(401);
    }
    expect(expire).not.toHaveBeenCalled();
  });

  it("refuses a missing or wrong secret", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret-value");
    for (const header of [undefined, "Bearer wrong", "s3cret-value", "Bearer s3cret-value-and-more"]) {
      expect((await call(header)).status).toBe(401);
    }
    expect(expire).not.toHaveBeenCalled();
  });

  it("runs the expiry for the scheduler and reports counts only", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret-value");
    const response = await call("Bearer s3cret-value");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, expired: 1, failed: 0, releasedUnits: 3 });
    expect(expire).toHaveBeenCalledWith();
  });

  it("answers 500 when an order could not be expired, so the scheduler shows it", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret-value");
    expire.mockResolvedValue({ expired: [], failed: ["AV-2"], releasedUnits: 0 });
    expect((await call("Bearer s3cret-value")).status).toBe(500);
  });
});
