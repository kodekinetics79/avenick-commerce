import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), findUnique: vi.fn(), apply: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireSellerActionPermission: mocks.authorize }));
vi.mock("@avenick/database", () => ({ db: { returnRequest: { findUnique: mocks.findUnique } }, setReturnStatus: mocks.apply }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(url); } }));
import { setReturnStatus } from "../actions";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.authorize.mockResolvedValue({ seller: { id: "seller-a" }, userId: "staff-a" });
  mocks.findUnique.mockResolvedValue({ id: "return-a", sellerId: "seller-a" });
});

describe("return action failure privacy", () => {
  it("does not put database exceptions into the browser URL or rendered flash", async () => {
    mocks.apply.mockRejectedValue(new Error('Invalid prisma.refund.create invocation: connection postgres://private-host customer secret'));
    await expect(setReturnStatus("return-a", "APPROVED")).rejects.toThrow("/returns?returnError=returns.action.updateFailed");
  });
  it("retains actionable state-machine refusals", async () => {
    const reason = "Cannot move a requested return to refunded";
    mocks.apply.mockRejectedValue(new Error(reason));
    await expect(setReturnStatus("return-a", "REFUNDED")).rejects.toThrow(`/returns?returnError=${encodeURIComponent(reason)}`);
  });
  it("tells the seller why it cannot confirm a refund", async () => {
    const reason = "Only a platform administrator can confirm a refund";
    mocks.apply.mockRejectedValue(new Error(reason));
    await expect(setReturnStatus("return-a", "REFUNDED")).rejects.toThrow(`/returns?returnError=${encodeURIComponent(reason)}`);
  });
  it("denies view-only staff before reading or mutating a return", async () => {
    mocks.authorize.mockRejectedValue(new Error("Seller permission required: returns.manage"));
    await expect(setReturnStatus("return-a", "APPROVED")).rejects.toThrow("Seller permission required");
    expect(mocks.findUnique).not.toHaveBeenCalled();
    expect(mocks.apply).not.toHaveBeenCalled();
  });
  it("rejects a cross-seller identifier before calling the workflow", async () => {
    mocks.findUnique.mockResolvedValue({ id: "return-b", sellerId: "seller-b" });
    await expect(setReturnStatus("return-b", "APPROVED")).rejects.toThrow("returns.action.notOnAccount");
    expect(mocks.apply).not.toHaveBeenCalled();
  });
});

describe("goods received", () => {
  const form = (ticked: boolean) => {
    const data = new FormData();
    if (ticked) data.set("resaleable", "on");
    return data;
  };
  it.each([true, false])("passes on whether the goods can be sold again (%s)", async (ticked) => {
    mocks.apply.mockResolvedValue({});
    await expect(setReturnStatus("return-a", "RECEIVED", form(ticked))).rejects.toThrow("returnDone");
    expect(mocks.apply).toHaveBeenCalledWith(expect.objectContaining({ status: "RECEIVED", resaleable: ticked }));
  });
  it("sends no sellable mark with any other decision", async () => {
    mocks.apply.mockResolvedValue({});
    await expect(setReturnStatus("return-a", "IN_TRANSIT", form(true))).rejects.toThrow("returnDone");
    expect(mocks.apply.mock.calls[0]![0]).not.toHaveProperty("resaleable");
  });
});
