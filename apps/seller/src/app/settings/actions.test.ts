import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), update: vi.fn(), log: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireSellerActionPermission: mocks.authorize }));
vi.mock("@avenick/database", async () => {
  const actual = await vi.importActual<typeof import("@avenick/database")>("@avenick/database");
  return { isValidIban: actual.isValidIban, normaliseIban: actual.normaliseIban, updateSellerSettings: mocks.update };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("@avenick/observability", () => ({ log: { error: mocks.log } }));
import { updateSellerBankAction, updateSellerProfileAction } from "./actions";
import { editableNames } from "./editable-names";

const bank = { iban: "SA03 8000 0000 6080 1016 7519", bankName: "Example Bank", accountName: "Example Supplier" };
const form = (input: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(input)) data.set(key, value);
  return data;
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.authorize.mockResolvedValue({ seller: { id: "cseller0001", userId: "cowner0001" }, userId: "cowner0001" });
  mocks.update.mockResolvedValue({ changed: ["bankDetails"] });
});

describe("settings action authority and privacy", () => {
  it("refuses staff even if settings.manage was granted", async () => {
    mocks.authorize.mockResolvedValue({ seller: { id: "cseller0001", userId: "cowner0001" }, userId: "cstaff00001" });
    expect(await updateSellerBankAction({}, form(bank))).toEqual({ error: "settingsErrors.payoutOwnerRequired" });
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it("derives payout ownership from the session and normalizes the IBAN", async () => {
    expect(await updateSellerBankAction({}, form({ ...bank, sellerId: "foreign", actorId: "foreign" }))).toMatchObject({ ok: true });
    expect(mocks.update).toHaveBeenCalledWith({ sellerId: "cseller0001", actorId: "cowner0001", bank: { ...bank, iban: "SA0380000000608010167519" } });
  });
  it("reports revoked capability without calling persistence", async () => {
    mocks.authorize.mockRejectedValue(new Error("Seller permission required: settings.manage"));
    expect(await updateSellerBankAction({}, form(bank))).toEqual({ error: "settingsErrors.permissionWithdrawn" });
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it("omits persistence error payloads from payout responses and logs", async () => {
    const error = Object.assign(new Error(JSON.stringify(bank)), { name: "PrismaClientValidationError" });
    mocks.update.mockRejectedValue(error);
    expect(await updateSellerBankAction({}, form(bank))).toEqual({ error: "settingsErrors.payoutSaveFailed" });
    const logged = JSON.stringify(mocks.log.mock.calls);
    for (const value of Object.values(bank)) expect(logged).not.toContain(value);
  });
  it("rejects invalid bank fields before persistence", async () => {
    expect(await updateSellerBankAction({}, form({ ...bank, iban: "invalid" }))).toHaveProperty("error");
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it("excludes registration and platform decisions from profile edits", async () => {
    mocks.update.mockResolvedValue({ changed: ["city"] });
    const profile = { businessNameEn: "Example Supplier", businessNameAr: "", description: "", descriptionAr: "", city: "Dubai" };
    expect(await updateSellerProfileAction({}, form({ ...profile, sellerId: "foreign", status: "ACTIVE", commissionRate: "0", crNumber: "changed" }))).toEqual({ ok: true, changed: ["city"] });
    expect(mocks.update).toHaveBeenCalledWith({ sellerId: "cseller0001", actorId: "cowner0001", profile: { ...profile, businessNameAr: null, description: null, descriptionAr: null } });
  });
});

describe("business name awaiting approval", () => {
  const profile = { businessNameEn: "New name", businessNameAr: "", description: "", descriptionAr: "", city: "Dubai" };

  it("says the new name is waiting rather than saved", async () => {
    mocks.update.mockResolvedValue({ changed: ["nameChangeRequest"], pendingApproval: true });
    expect(await updateSellerProfileAction({}, form(profile))).toEqual({ ok: true, changed: ["nameChangeRequest"], pendingApproval: true });
  });

  it("edits the waiting request, so saving other fields does not withdraw it", () => {
    const live = { businessNameEn: "Live", businessNameAr: "الحالي", pendingBusinessNameEn: "Wanted", pendingBusinessNameAr: null };
    expect(editableNames({ ...live, nameChangeRequestedAt: new Date() })).toEqual({ businessNameEn: "Wanted", businessNameAr: null });
    expect(editableNames({ ...live, nameChangeRequestedAt: null })).toEqual({ businessNameEn: "Live", businessNameAr: "الحالي" });
  });
});
