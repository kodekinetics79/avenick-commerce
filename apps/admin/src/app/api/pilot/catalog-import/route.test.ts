import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  getCurrentAdmin: vi.fn(),
  validatePilotCatalog: vi.fn(),
  applyPilotCatalog: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentAdmin: mocks.getCurrentAdmin }));
vi.mock("@avenick/database/pilot-catalog", () => ({
  validatePilotCatalog: mocks.validatePilotCatalog,
  applyPilotCatalog: mocks.applyPilotCatalog,
}));

import { POST } from "./route";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getCurrentAdmin.mockResolvedValue({ userId: "admin-1", role: "ADMIN" });
  mocks.validatePilotCatalog.mockReturnValue({ errors: [], warnings: [] });
});

describe("pilot catalog bounded request body", () => {
  it("validates an authenticated small catalog", async () => {
    const request = new NextRequest("https://admin.test/api/pilot/catalog-import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ version: 1, records: [] }),
    });

    const response = await POST(request);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ success: true, applied: false });
    expect(mocks.validatePilotCatalog).toHaveBeenCalledTimes(1);
  });

  it("stops a chunked upload after the documented 8 MB compressed limit", async () => {
    const request = new NextRequest("https://admin.test/api/pilot/catalog-import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: new Uint8Array(8 * 1024 * 1024 + 1),
    });

    const response = await POST(request);

    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: "Catalog upload exceeds the 8 MB pilot-import limit",
    });
    expect(mocks.validatePilotCatalog).not.toHaveBeenCalled();
  });
});
