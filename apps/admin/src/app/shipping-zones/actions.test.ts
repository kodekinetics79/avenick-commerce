import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ session: vi.fn(), zone: vi.fn(), rate: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireAdminSession: mocks.session }));
vi.mock("@avenick/database", () => ({ createShippingZone: mocks.zone, upsertShippingRate: mocks.rate, ShippingBandInvalidError: class extends Error {}, ShippingZoneOverlapError: class extends Error {} }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
import { createZoneAction, saveRateAction } from "./actions";
beforeEach(() => { vi.resetAllMocks(); mocks.session.mockResolvedValue({ userId: "current-admin" }); });
describe("shipping administrator provenance", () => {
  it("passes the authenticated actor into the transactional zone writer", async () => {
    const form = new FormData();
    for (const [key, value] of Object.entries({ code: "TEST_ZONE", nameEn: "Test zone", nameAr: "منطقة اختبار", countries: "AE", isActive: "on" })) form.set(key, value);
    await expect(createZoneAction(form)).resolves.toEqual({ ok: true });
    expect(mocks.zone).toHaveBeenCalledWith(expect.objectContaining({ code: "TEST_ZONE", countries: ["AE"] }), "current-admin");
  });
  it("passes the authenticated actor and selected rate to the transactional tariff writer", async () => {
    const form = new FormData();
    for (const [key, value] of Object.entries({ zoneId: "zone", rateId: "rate", currency: "AED", minWeightKg: "0", price: "18" })) form.set(key, value);
    await expect(saveRateAction(form)).resolves.toEqual({ ok: true });
    expect(mocks.rate).toHaveBeenCalledWith("rate", expect.objectContaining({ zoneId: "zone", price: 18 }), "current-admin");
  });
  it("makes no configuration write when session authorization fails", async () => {
    mocks.session.mockRejectedValue(new Error("Forbidden"));
    await expect(createZoneAction(new FormData())).rejects.toThrow("Forbidden");
    await expect(saveRateAction(new FormData())).rejects.toThrow("Forbidden");
    expect(mocks.zone).not.toHaveBeenCalled(); expect(mocks.rate).not.toHaveBeenCalled();
  });
});
