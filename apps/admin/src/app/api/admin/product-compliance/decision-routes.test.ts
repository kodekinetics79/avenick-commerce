import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class DocumentNotPendingError extends Error {
    constructor(readonly documentId: string, readonly currentStatus: string) {
      super(`not pending: ${currentStatus}`);
    }
  }
  return {
    DocumentNotPendingError,
    admin: vi.fn(),
    review: vi.fn(),
    log: vi.fn(),
  };
});

vi.mock("@/lib/auth", () => ({ getCurrentAdmin: mocks.admin }));
vi.mock("@avenick/database", () => ({
  DocumentNotPendingError: mocks.DocumentNotPendingError,
  reviewProductCompliance: mocks.review,
}));
vi.mock("@avenick/observability", () => ({ log: { error: mocks.log } }));

import { PUT as approve } from "./[id]/approve/route";
import { PUT as reject } from "./[id]/reject/route";

const id = "cdocument0001";
const adminId = "cadmin000001";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.admin.mockResolvedValue({ userId: adminId });
  mocks.review.mockResolvedValue({ id, status: "APPROVED" });
});

describe("product compliance decision routes", () => {
  it.each([
    ["approve", (documentId: string) => approve(new Request("https://admin.test") as never, { params: Promise.resolve({ id: documentId }) })],
    ["reject", (documentId: string) => reject(new Request("https://admin.test", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ reason: "Wrong product" }) }) as never, { params: Promise.resolve({ id: documentId }) })],
  ] as const)("requires admin authority for %s", async (_name, call) => {
    mocks.admin.mockResolvedValue(null);
    const response = await call(id);
    expect(response.status).toBe(403);
    expect(mocks.review).not.toHaveBeenCalled();
  });

  it("approves a pending product document through the product review service", async () => {
    const response = await approve(new Request("https://admin.test") as never, { params: Promise.resolve({ id }) });
    expect(response.status).toBe(200);
    expect(mocks.review).toHaveBeenCalledWith(id, "APPROVED", adminId);
  });

  it("requires and trims a rejection reason", async () => {
    const bad = await reject(new Request("https://admin.test", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ reason: "  " }) }) as never, { params: Promise.resolve({ id }) });
    expect(bad.status).toBe(400);

    const response = await reject(new Request("https://admin.test", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ reason: "  Wrong product  " }) }) as never, { params: Promise.resolve({ id }) });
    expect(response.status).toBe(200);
    expect(mocks.review).toHaveBeenCalledWith(id, "REJECTED", adminId, "Wrong product");
  });

  it("reports a concurrent prior decision as a 409", async () => {
    mocks.review.mockRejectedValue(new mocks.DocumentNotPendingError(id, "APPROVED"));
    const response = await approve(new Request("https://admin.test") as never, { params: Promise.resolve({ id }) });
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ currentStatus: "APPROVED" });
    expect(mocks.log).not.toHaveBeenCalled();
  });
});
