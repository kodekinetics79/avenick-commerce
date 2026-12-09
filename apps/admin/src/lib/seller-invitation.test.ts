import { afterEach, describe, expect, it, vi } from "vitest";
import {
  resolveSellerInvitationConfiguration,
  sendSellerSetupInvitation,
} from "./seller-invitation";

const ENV = { ...process.env };

describe("seller setup invitation delivery", () => {
  afterEach(() => {
    process.env = { ...ENV };
    vi.unstubAllGlobals();
  });

  it("fails configuration closed unless provider key, sender and customer origin all exist", () => {
    delete process.env.RESEND_API_KEY;
    delete process.env.RESEND_FROM_EMAIL;
    delete process.env.NEXT_PUBLIC_CUSTOMER_PORTAL_URL;
    delete process.env.NEXT_PUBLIC_SELLER_PORTAL_URL;
    expect(resolveSellerInvitationConfiguration()).toBeNull();
  });

  it("requires provider acceptance with a message id", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "mail-123" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetch);

    await expect(sendSellerSetupInvitation({
      configuration: {
        apiKey: "provider-key",
        from: "Avenick <noreply@example.test>",
        customerOrigin: "https://customer.example.test",
        sellerOrigin: "https://seller.example.test",
      },
      to: "owner@example.test",
      ownerName: "<img src=x onerror=alert(1)>",
      businessName: "Safe <script>alert(1)</script> Supplies",
      setupUrl: "https://customer.example.test/auth/reset-password?token=secret",
      locale: "en",
    })).resolves.toEqual({ providerMessageId: "mail-123" });

    const body = JSON.parse(fetch.mock.calls[0]![1].body as string);
    expect(body.to).toEqual(["owner@example.test"]);
    expect(body.html).toContain("Choose a password");
    expect(body.html).toContain("&lt;script&gt;");
    expect(body.html).not.toContain("<script>");
    expect(body.html).not.toContain("<img");
    expect(body.html).not.toContain("provider-key");
  });

  it("rejects provider errors instead of returning a fake sent outcome", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("denied", { status: 422 })));

    await expect(sendSellerSetupInvitation({
      configuration: {
        apiKey: "provider-key",
        from: "Avenick <noreply@example.test>",
        customerOrigin: "https://customer.example.test",
        sellerOrigin: "https://seller.example.test",
      },
      to: "owner@example.test",
      ownerName: "Amina",
      businessName: "Safe Supplies",
      setupUrl: "https://customer.example.test/auth/reset-password?token=secret",
      locale: "en",
    })).rejects.toThrow(/provider refused/i);
  });
});
