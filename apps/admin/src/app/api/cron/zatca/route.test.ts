import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const submitDueDocuments = vi.hoisted(() => vi.fn());
vi.mock("@avenick/database", () => ({ submitDueDocuments }));

import { GET, maxDuration } from "./route";

const call = (authorization?: string) =>
  GET(new Request("http://localhost/api/cron/zatca", authorization === undefined ? {} : { headers: { authorization } }));

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "example-cron-secret");
  submitDueDocuments.mockReset().mockResolvedValue({ submitted: 0, failed: 0 });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("the scheduled submission route", () => {
  it.each([
    ["no header", undefined],
    ["an empty header", ""],
    ["another secret", "Bearer another-secret"],
    ["the secret without Bearer", "example-cron-secret"],
    ["a longer secret", "Bearer example-cron-secret-and-more"],
    ["a shorter secret", "Bearer example-cron"],
  ])("answers 401 to %s and sends nothing", async (_, authorization) => {
    const response = await call(authorization);
    expect(response.status).toBe(401);
    expect(submitDueDocuments).not.toHaveBeenCalled();
  });

  it.each(["", undefined])("refuses every caller while the secret is %j", async (secret) => {
    vi.stubEnv("CRON_SECRET", secret as string);
    for (const authorization of [undefined, "Bearer ", "Bearer undefined", "Bearer example-cron-secret"]) {
      expect((await call(authorization)).status).toBe(401);
    }
    expect(submitDueDocuments).not.toHaveBeenCalled();
  });

  it("repeats until a run finds nothing to send, and says how much it did", async () => {
    submitDueDocuments
      .mockResolvedValueOnce({ submitted: 3, failed: 1 })
      .mockResolvedValueOnce({ submitted: 2, failed: 0 });
    const response = await call("Bearer example-cron-secret");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ submitted: 5, failed: 1, runs: 3 });
    expect(submitDueDocuments).toHaveBeenCalledTimes(3);
    expect(submitDueDocuments.mock.calls[0]![0]).toBeGreaterThanOrEqual(50);
  });

  it("stops when its time is up, though documents are still being sent", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
    submitDueDocuments.mockImplementation(async () => {
      vi.setSystemTime(Date.now() + 20_000);
      return { submitted: 1, failed: 0 };
    });
    const response = await call("Bearer example-cron-secret");
    expect(await response.json()).toEqual({ submitted: 3, failed: 0, runs: 3 });
  });

  it("gives every run the same deadline, well inside the function's limit", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
    const started = Date.now();
    submitDueDocuments.mockResolvedValueOnce({ submitted: 1, failed: 0 });
    await call("Bearer example-cron-secret");
    expect(submitDueDocuments.mock.calls.map(([, deps]) => deps)).toEqual([
      { deadline: started + 45_000 },
      { deadline: started + 45_000 },
    ]);
    expect(maxDuration * 1000).toBeGreaterThan(45_000);
  });

  it("says nothing about a failure but that it happened", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    submitDueDocuments.mockRejectedValue(new Error("secret detail"));
    const response = await call("Bearer example-cron-secret");
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("secret detail");
    logged.mockRestore();
  });

  it("is scheduled once a day", () => {
    const config = JSON.parse(readFileSync(fileURLToPath(new URL("../../../../../vercel.json", import.meta.url)), "utf8"));
    expect(config.crons).toEqual([{ path: "/api/cron/zatca", schedule: expect.stringMatching(/^\d{1,2} \d{1,2} \* \* \*$/) }]);
  });
});
