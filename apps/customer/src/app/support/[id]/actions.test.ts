import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class SupportRefusal extends Error {}
  return {
    SupportRefusal,
    buyerId: vi.fn(),
    reply: vi.fn(),
    limit: vi.fn(),
    redirect: vi.fn((to: string) => { throw new Error(`REDIRECT ${to}`); }),
  };
});

vi.mock("@/lib/signed-in-buyer", () => ({ signedInBuyerId: mocks.buyerId }));
vi.mock("@avenick/database", () => ({ SupportRefusal: mocks.SupportRefusal, replyToBuyerSupportTicket: mocks.reply }));
vi.mock("@avenick/auth/rate-limit", () => ({
  checkRateLimit: mocks.limit,
  RATE_LIMITS: { messageReply: { name: "message-reply", limit: 60, windowMs: 3_600_000 } },
}));
vi.mock("@avenick/observability", () => ({ log: { error: vi.fn() } }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

import { replyTicket } from "./actions";

const ticketId = "cticket0000001";
const form = () => {
  const data = new FormData();
  data.set("body", "Still broken");
  data.set("userId", "cvictim0000001");
  return data;
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.buyerId.mockResolvedValue("cbuyer00000001");
  mocks.limit.mockResolvedValue({ ok: true });
  mocks.reply.mockResolvedValue({});
});

it("requires sign-in with a way back", async () => {
  mocks.buyerId.mockResolvedValue(null);
  await expect(replyTicket(ticketId, {}, form())).rejects.toThrow(`REDIRECT /login?callbackUrl=${encodeURIComponent(`/support/${ticketId}`)}`);
  expect(mocks.reply).not.toHaveBeenCalled();
});

it("replies as the signed-in owner", async () => {
  expect(await replyTicket(ticketId, {}, form())).toEqual({ ok: true, message: "messages.sent" });
  expect(mocks.reply).toHaveBeenCalledWith({ userId: "cbuyer00000001", ticketId, body: "Still broken" });
  expect(mocks.limit).toHaveBeenCalledWith(expect.anything(), "support:cbuyer00000001");
});

it("limits, shows refusals and hides other failures", async () => {
  mocks.limit.mockResolvedValueOnce({ ok: false });
  expect(await replyTicket(ticketId, {}, form())).toEqual({ error: "errors.rateLimited" });
  expect(mocks.reply).not.toHaveBeenCalled();
  mocks.reply.mockRejectedValueOnce(new mocks.SupportRefusal("Closed tickets cannot receive replies"));
  expect(await replyTicket(ticketId, {}, form())).toEqual({ error: "Closed tickets cannot receive replies" });
  mocks.reply.mockRejectedValueOnce(new Error("db down"));
  expect(await replyTicket(ticketId, {}, form())).toEqual({ error: "errors.failed" });
});
