import crypto from "crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  applyCheckoutPaymentEvent: vi.fn(),
  recordEvent: vi.fn(),
}));

vi.mock("@avenick/database", () => ({
  applyCheckoutPaymentEvent: mocks.applyCheckoutPaymentEvent,
}));
vi.mock("@avenick/observability", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  recordEvent: mocks.recordEvent,
  withSpan: async (_name: string, work: (span: { setAttribute: () => void }) => unknown) =>
    work({ setAttribute: vi.fn() }),
}));

import { POST } from "./route";
import { MAX_CHECKOUT_WEBHOOK_BYTES } from "./webhook-policy";

const SECRET = "checkout-webhook-test-secret";
const payload = JSON.stringify({
  id: "evt_1",
  type: "payment_approved",
  data: {
    id: "pay_1",
    amount: 10_500,
    currency: "AED",
    metadata: { orderId: "order_1", paymentAttemptId: "attempt_1" },
  },
});

function signedRequest(body: string, headers: Record<string, string> = {}) {
  const signature = crypto.createHmac("sha256", SECRET).update(body, "utf8").digest("hex");
  return new NextRequest("https://customer.test/api/payments/webhook", {
    method: "POST",
    body,
    headers: { "cko-signature": signature, ...headers },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("CHECKOUT_WEBHOOK_SECRET", SECRET);
  mocks.applyCheckoutPaymentEvent.mockResolvedValue({ replay: false });
});

afterEach(() => vi.unstubAllEnvs());

describe("Checkout.com webhook boundary", () => {
  it("accepts a correctly signed bounded event", async () => {
    const response = await POST(signedRequest(payload));

    expect(response.status).toBe(200);
    expect(mocks.applyCheckoutPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({ eventId: "evt_1", orderId: "order_1", amount: 10_500 }),
    );
  });

  it("rejects a declared oversized body before reading or processing it", async () => {
    const response = await POST(
      signedRequest(payload, { "content-length": String(MAX_CHECKOUT_WEBHOOK_BYTES + 1) }),
    );

    expect(response.status).toBe(413);
    expect(mocks.applyCheckoutPaymentEvent).not.toHaveBeenCalled();
  });

  it("rejects an oversized chunked body even without a content-length header", async () => {
    const chunk = new Uint8Array(MAX_CHECKOUT_WEBHOOK_BYTES / 2);
    const cancelled = vi.fn();
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        controller.enqueue(sent < 3 ? chunk : new Uint8Array(1));
      },
      cancel: cancelled,
    });
    const request = new NextRequest("https://customer.test/api/payments/webhook", {
      method: "POST",
      body,
      headers: { "cko-signature": "0".repeat(64) },
      // Node's fetch runtime requires this for streamed request bodies; the
      // DOM RequestInit type intentionally omits the server-only extension.
      duplex: "half",
    } as ConstructorParameters<typeof NextRequest>[1]);
    const response = await POST(request);

    expect(response.status).toBe(413);
    expect(cancelled).toHaveBeenCalled();
    expect(mocks.applyCheckoutPaymentEvent).not.toHaveBeenCalled();
  });

  it("rejects malformed signatures without processing payment state", async () => {
    const request = signedRequest(payload, { "cko-signature": "a".repeat(100_000) });
    const response = await POST(request);

    expect(response.status).toBe(401);
    expect(mocks.applyCheckoutPaymentEvent).not.toHaveBeenCalled();
  });
});
