import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ portalUrl: vi.fn() }));
vi.mock("@avenick/utils/portal-config", () => ({ portalUrl: mocks.portalUrl }));

import { GET } from "./route";

describe("seller account-recovery handoff", () => {
  beforeEach(() => mocks.portalUrl.mockReset());

  it("redirects to the configured customer recovery page", () => {
    mocks.portalUrl.mockReturnValue("https://avenick.com/auth/forgot-password");
    const response = GET();
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://avenick.com/auth/forgot-password");
    expect(mocks.portalUrl).toHaveBeenCalledWith("customer", "/auth/forgot-password");
  });

  it("fails closed when the customer portal is not configured", async () => {
    mocks.portalUrl.mockReturnValue(null);
    const response = GET();
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toMatchObject({ success: false });
  });
});
