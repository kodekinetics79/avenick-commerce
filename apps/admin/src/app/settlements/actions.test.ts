import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), status: vi.fn(), generate: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireAdminSession: mocks.auth }));
vi.mock("@avenick/database", () => ({ setPayoutStatus: mocks.status, generateSellerPayouts: mocks.generate }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next/navigation", () => ({ redirect: (path: string) => { throw new Error(`REDIRECT:${path}`); } }));
import { startPayoutProcessing, markPayoutPaid, generatePayoutsForPeriod } from "./actions";
beforeEach(() => { vi.resetAllMocks(); mocks.auth.mockResolvedValue({ userId: "admin" }); });
describe("payout review feedback", () => {
  it("returns a missing transfer reference to the review page without a write", async () => {
    await expect(markPayoutPaid("payout", new FormData())).rejects.toThrow("REDIRECT:/settlements?payoutError=referenceRequired");
    expect(mocks.status).not.toHaveBeenCalled();
  });
  it("returns a concurrent or stale payout decision refusal to the review page", async () => {
    mocks.status.mockRejectedValue(new Error("Cannot move a paid payout to processing"));
    await expect(startPayoutProcessing("payout")).rejects.toThrow("REDIRECT:/settlements?payoutError=Cannot+move");
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("returns a payout emptied by refunds to the review page", async () => {
    mocks.status.mockRejectedValue(new Error("There is nothing left to pay on this payout, so it cannot be marked paid"));
    const form = new FormData(); form.set("reference", "BANK-1");
    await expect(markPayoutPaid("payout", form)).rejects.toThrow("REDIRECT:/settlements?payoutError=NOTHING_LEFT_TO_PAY");
  });
  it("returns a payout taken up by a refund debt to the review page", async () => {
    mocks.status.mockRejectedValue(new Error("The seller's refund debt takes this whole payout, so no transfer was started."));
    await expect(startPayoutProcessing("payout")).rejects.toThrow("REDIRECT:/settlements?payoutError=DEBT_TAKES_PAYOUT");
  });
  it("does not expose unexpected database errors as URL feedback", async () => {
    mocks.status.mockRejectedValue(new Error("database connection failed"));
    await expect(startPayoutProcessing("payout")).rejects.toThrow("database connection failed");
  });
  it("preserves successful writes and their administrator identity", async () => {
    const form = new FormData(); form.set("reference", " BANK-1 ");
    await markPayoutPaid("payout", form);
    expect(mocks.status).toHaveBeenCalledWith({ payoutId: "payout", status: "PAID", actorId: "admin", reference: "BANK-1" });
    expect(mocks.revalidate).toHaveBeenCalledWith("/settlements");
  });
  it("refuses impossible calendar dates before generating payouts", async () => {
    const form = new FormData(); form.set("periodFrom", "2026-02-31"); form.set("periodTo", "2026-03-31");
    await expect(generatePayoutsForPeriod(form)).rejects.toThrow("invalidDate");
    expect(mocks.generate).not.toHaveBeenCalled();
  });
});
