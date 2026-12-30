import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ find: vi.fn(), error: vi.fn(), warn: vi.fn() }));
vi.mock("@avenick/database", () => ({ db: { sellerProfile: { findUnique: mocks.find } } }));
vi.mock("@avenick/observability", () => ({ log: { error: mocks.error, warn: mocks.warn } }));
import { sendPayoutChangeNotice } from "../payout-change-notice";

const fetchMock = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("RESEND_API_KEY", "re_test");
  vi.stubEnv("RESEND_FROM_EMAIL", "notices@example.com");
  fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
  mocks.find.mockResolvedValue({ businessNameEn: "Example <Supplier>", businessNameAr: null, user: { email: "owner@example.com", language: "EN" } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const sent = () => JSON.parse(fetchMock.mock.calls[0]![1].body as string) as { to: string[]; subject: string; html: string };

describe("payout account change notice", () => {
  it("tells the seller owner the payout account changed, without bank data", async () => {
    await sendPayoutChangeNotice("cseller0001");
    expect(sent().to).toEqual(["owner@example.com"]);
    expect(sent().subject).toMatch(/payout bank account was changed/i);
    expect(sent().html).toContain("Example &lt;Supplier&gt;");
    expect(sent().html).not.toMatch(/SA\d{2}/);
  });
  it("writes to an Arabic-language owner in Arabic", async () => {
    mocks.find.mockResolvedValue({ businessNameEn: "Example", businessNameAr: "مورد", user: { email: "owner@example.com", language: "AR" } });
    await sendPayoutChangeNotice("cseller0001");
    expect(sent().subject).toContain("الحساب البنكي");
    expect(sent().html).toContain('dir="rtl"');
  });
  it("does not throw when no sender is configured, and says so in the log", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    await expect(sendPayoutChangeNotice("cseller0001")).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.warn).toHaveBeenCalled();
  });
  it("does not throw when the provider or the database fails", async () => {
    fetchMock.mockRejectedValue(new Error("network down"));
    await expect(sendPayoutChangeNotice("cseller0001")).resolves.toBeUndefined();
    fetchMock.mockResolvedValue(new Response("{}", { status: 422 }));
    await expect(sendPayoutChangeNotice("cseller0001")).resolves.toBeUndefined();
    mocks.find.mockRejectedValue(new Error("database down"));
    await expect(sendPayoutChangeNotice("cseller0001")).resolves.toBeUndefined();
    expect(mocks.error).toHaveBeenCalledTimes(3);
  });
});
