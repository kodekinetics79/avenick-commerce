import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findMany: vi.fn(), findCoupon: vi.fn() }));
vi.mock("../index", () => ({ db: { commercePromotion: { findMany: mocks.findMany }, promotionCoupon: { findUnique: mocks.findCoupon } } }));

import { evaluateCommercePromotions, type PromotionLine } from "../services/promotions";

const line = (key: string): PromotionLine => ({ key, productId: key, categoryId: "c", sellerId: "s", quantity: 1, baseUnitPrice: 1 });
const promotion = (id: string, value: number, eligibility: object = {}) => ({
  id, name: id, type: "FIXED_AMOUNT", value, eligibility, minOrderAmount: null,
  maxDiscountAmount: null, scope: "PLATFORM", sellerId: null, companyId: null,
  usageLimit: null, perCustomerLimit: null, campaignBudget: null, stackable: true, priority: 0,
});

describe("promotion allocation conservation", () => {
  beforeEach(() => { mocks.findMany.mockReset(); mocks.findCoupon.mockReset(); });

  it("allocates exactly two cents across four equal eligible lines", async () => {
    mocks.findMany.mockResolvedValue([promotion("small", 0.02)]);
    const result = await evaluateCommercePromotions({ userId: "user", currency: "USD", lines: [line("a"), line("b"), line("c"), line("d")] });
    expect(result.discountAmount).toBe(0.02);
    expect(result.applied.map((p) => p.discount)).toEqual([0.02]);
    expect(Math.round(Object.values(result.lineDiscounts).reduce((sum, d) => sum + d, 0) * 100)).toBe(2);
  });

  it("does not apply a second promotion to an already fully discounted eligible line", async () => {
    mocks.findMany.mockResolvedValue([promotion("first", 1, { productIds: ["a"] }), promotion("second", 1, { productIds: ["a"] })]);
    const result = await evaluateCommercePromotions({ userId: "user", currency: "USD", lines: [line("a"), line("b")] });
    expect(result.lineDiscounts.a).toBe(1);
    expect(result.discountAmount).toBe(1);
    expect(result.applied.map((p) => p.discount)).toEqual([1]);
  });

  it("caps a stacked coupon to the remaining value of its eligible line", async () => {
    mocks.findMany.mockResolvedValue([promotion("automatic", 0.8, { productIds: ["a"] }), promotion("coupon", 0.5, { productIds: ["a"], requiresCoupon: true })]);
    mocks.findCoupon.mockResolvedValue({ id: "coupon-id", promotionId: "coupon", code: "SAVE", status: "ACTIVE", startsAt: null, endsAt: null, usageLimit: null, perCustomerLimit: null });
    const result = await evaluateCommercePromotions({ userId: "user", currency: "USD", couponCode: "SAVE", lines: [line("a"), line("b")] });
    expect(result.lineDiscounts.a).toBe(1);
    expect(result.discountAmount).toBe(1);
    expect(result.applied.map((p) => p.discount)).toEqual([0.8, 0.2]);
  });

  it("distributes a discount by remaining value without touching ineligible lines", async () => {
    mocks.findMany.mockResolvedValue([promotion("weighted", 0.05, { productIds: ["a", "b", "c"] })]);
    const result = await evaluateCommercePromotions({ userId: "user", currency: "USD", lines: [line("a"), { ...line("b"), baseUnitPrice: 2 }, { ...line("c"), baseUnitPrice: 3 }, line("other")] });
    expect(result.lineDiscounts).toEqual({ a: 0.01, b: 0.02, c: 0.02 });
    expect(result.discountAmount).toBe(0.05);
    expect(result.applied[0]?.discount).toBe(0.05);
  });

  it("uses exact integer remainders for large supported line values", async () => {
    mocks.findMany.mockResolvedValue([promotion("large", 96270248239777 / 100)]);
    const basket = [51204707355725, 33509985196466, 62166014235869].map((cents, i) => ({ ...line(String(i)), baseUnitPrice: cents / 100 }));
    const result = await evaluateCommercePromotions({ userId: "user", currency: "USD", lines: basket });
    expect(basket.map((item) => Math.round(result.lineDiscounts[item.key]! * 100))).toEqual([33561180334553, 21963501292447, 40745566612777]);
  });

  it("preserves cents and line ceilings across varying basket sizes and amounts", async () => {
    for (let size = 2; size <= 12; size++) {
      for (let cents = 1; cents <= 25; cents++) {
        mocks.findMany.mockResolvedValue([promotion("test", cents / 100)]);
        const basket = Array.from({ length: size }, (_, i) => line(String(i)));
        const result = await evaluateCommercePromotions({ userId: "user", currency: "USD", lines: basket });
        expect(Math.round(result.discountAmount * 100)).toBe(cents);
        expect(Math.round(result.applied.reduce((sum, p) => sum + p.discount, 0) * 100)).toBe(cents);
        for (const item of basket) expect(result.lineDiscounts[item.key] ?? 0).toBeLessThanOrEqual(1);
      }
    }
  });
});
