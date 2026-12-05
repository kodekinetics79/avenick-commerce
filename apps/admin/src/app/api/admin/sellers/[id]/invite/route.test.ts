import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  retry: vi.fn(),
  config: vi.fn(),
  mint: vi.fn(),
  send: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentAdmin: mocks.admin }));
vi.mock("@avenick/database", () => ({ retrySellerInvitation: mocks.retry }));
vi.mock("@avenick/auth", () => ({ mintPasswordResetToken: mocks.mint }));
vi.mock("@avenick/utils", () => ({ isRecordId: () => true }));
vi.mock("@/lib/seller-invitation", () => ({
  resolveSellerInvitationConfiguration: mocks.config,
  sendSellerSetupInvitation: mocks.send,
}));

import { POST } from "./route";

const params = { params: Promise.resolve({ id: "seller-1" }) };

describe("seller setup invitation retry route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.admin.mockResolvedValue({ userId: "admin-1" });
    mocks.config.mockReturnValue({
      apiKey: "provider-key",
      from: "Avenick <noreply@example.test>",
      customerOrigin: "https://customer.example.test",
      sellerOrigin: "https://seller.example.test",
    });
    mocks.mint.mockReturnValue("signed.token");
    mocks.send.mockResolvedValue({ providerMessageId: "mail-1" });
    mocks.retry.mockImplementation(async (_sellerId, _actorId, deliver) => deliver({
      userId: "owner-1",
      sellerId: "seller-1",
      ownerEmail: "owner@example.test",
      ownerName: "Amina",
      businessName: "Safe Supplies",
      language: "EN",
      passwordHash: null,
    }));
  });

  it("refuses an unauthenticated request before configuration or delivery", async () => {
    mocks.admin.mockResolvedValue(null);
    const response = await POST(new Request("https://admin.test"), params);
    expect(response.status).toBe(403);
    expect(mocks.config).not.toHaveBeenCalled();
    expect(mocks.retry).not.toHaveBeenCalled();
  });

  it("retries the durable pending shell and never returns its setup token", async () => {
    const response = await POST(new Request("https://admin.test"), params);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
    expect(mocks.retry).toHaveBeenCalledWith("seller-1", "admin-1", expect.any(Function));
    expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({
      to: "owner@example.test",
      setupUrl: "https://customer.example.test/auth/reset-password?token=signed.token",
    }));
  });

  it("fails closed when delivery configuration is unavailable", async () => {
    mocks.config.mockReturnValue(null);
    const response = await POST(new Request("https://admin.test"), params);
    expect(response.status).toBe(503);
    expect(mocks.retry).not.toHaveBeenCalled();
  });
});
