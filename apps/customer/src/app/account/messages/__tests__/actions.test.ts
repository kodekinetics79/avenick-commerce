import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class MessagingRefusal extends Error {}
  return {
    MessagingRefusal,
    buyerId: vi.fn(),
    start: vi.fn(),
    reply: vi.fn(),
    limit: vi.fn(),
    redirect: vi.fn((to: string) => { throw new Error(`REDIRECT ${to}`); }),
  };
});

vi.mock("@/lib/signed-in-buyer", () => ({ signedInBuyerId: mocks.buyerId }));
vi.mock("@avenick/database", () => ({
  MessagingRefusal: mocks.MessagingRefusal,
  startBuyerThread: mocks.start,
  replyToThreadAsBuyer: mocks.reply,
}));
vi.mock("@avenick/auth/rate-limit", () => ({
  checkRateLimit: mocks.limit,
  RATE_LIMITS: { messageReply: { name: "message-reply", limit: 60, windowMs: 3_600_000 } },
}));
vi.mock("@avenick/observability", () => ({ log: { error: vi.fn() } }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

import { replyThread, startThread } from "../actions";

const sellerId = "cseller0000001";
const orderId = "corder00000001";
const threadId = "cthread0000001";

function form(body: string) {
  const data = new FormData();
  data.set("body", body);
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.buyerId.mockResolvedValue("cbuyer00000001");
  mocks.limit.mockResolvedValue({ ok: true });
  mocks.start.mockResolvedValue({ thread: { id: threadId } });
  mocks.reply.mockResolvedValue({});
});

it("sends a signed-out buyer to sign in with a way back, and writes nothing", async () => {
  mocks.buyerId.mockResolvedValue(null);
  await expect(startThread({ sellerId, orderId }, {}, form("Hello"))).rejects.toThrow(
    `REDIRECT /login?callbackUrl=${encodeURIComponent(`/account/messages/new?sellerId=${sellerId}&orderId=${orderId}`)}`,
  );
  await expect(replyThread(threadId, {}, form("Hello"))).rejects.toThrow("REDIRECT /login?callbackUrl=");
  expect(mocks.start).not.toHaveBeenCalled();
  expect(mocks.reply).not.toHaveBeenCalled();
});

it("starts the thread as the signed-in buyer, never an id from the form, and opens it", async () => {
  const data = form("Is this in stock?");
  data.set("buyerId", "cvictim0000001");
  await expect(startThread({ sellerId, orderId }, {}, data)).rejects.toThrow(`REDIRECT /account/messages/${threadId}`);
  expect(mocks.start).toHaveBeenCalledWith({ buyerId: "cbuyer00000001", sellerId, orderId, productId: null, body: "Is this in stock?" });
});

it("writes nothing over the rate limit", async () => {
  mocks.limit.mockResolvedValue({ ok: false });
  expect(await startThread({ sellerId }, {}, form("Hi"))).toEqual({ error: "errors.rateLimited" });
  expect(await replyThread(threadId, {}, form("Hi"))).toEqual({ error: "errors.rateLimited" });
  expect(mocks.start).not.toHaveBeenCalled();
  expect(mocks.reply).not.toHaveBeenCalled();
});

it("refuses a malformed id without calling the service", async () => {
  expect(await startThread({ sellerId: "../admin" }, {}, form("Hi"))).toEqual({ error: "errors.failed" });
  expect(await replyThread("//evil.test", {}, form("Hi"))).toEqual({ error: "errors.failed" });
  expect(mocks.start).not.toHaveBeenCalled();
  expect(mocks.reply).not.toHaveBeenCalled();
});

it("shows a messaging refusal but hides any other failure", async () => {
  mocks.reply.mockRejectedValueOnce(new mocks.MessagingRefusal("This thread is closed"));
  expect(await replyThread(threadId, {}, form("Hi"))).toEqual({ error: "This thread is closed" });
  mocks.reply.mockRejectedValueOnce(new Error("connect ECONNREFUSED 10.0.0.1"));
  expect(await replyThread(threadId, {}, form("Hi"))).toEqual({ error: "errors.failed" });
  expect(await replyThread(threadId, {}, form("Hi"))).toEqual({ ok: true, message: "messages.sent" });
});
