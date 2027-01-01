import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  save: vi.fn(),
  start: vi.fn(),
  resume: vi.fn(),
  disconnect: vi.fn(),
  submit: vi.fn(),
  rateLimit: vi.fn(),
  log: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireSellerActionPermission: mocks.authorize }));
vi.mock("@avenick/auth/rate-limit", () => ({
  checkRateLimit: mocks.rateLimit,
  RATE_LIMITS: { zatcaOnboarding: { name: "zatca-onboarding" } },
}));
vi.mock("@avenick/database", async () => {
  const actual = await vi.importActual<typeof import("@avenick/database")>("@avenick/database");
  return {
    ZatcaError: actual.ZatcaError,
    saveTaxProfile: mocks.save,
    startOnboarding: mocks.start,
    resumeOnboarding: mocks.resume,
    disconnectUnit: mocks.disconnect,
    submitDocument: mocks.submit,
  };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string, values?: object) => (values ? `${key} ${JSON.stringify(values)}` : key),
}));
vi.mock("@avenick/observability", () => ({ log: { error: mocks.log } }));

import { ZatcaError } from "@avenick/database";
import { connectUnitAction, disconnectUnitAction, resumeUnitAction, saveProfileAction } from "./actions";

const OTP = "482913";
const form = (input: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(input)) data.set(key, value);
  return data;
};
const profile = {
  vatStatus: "REGISTERED",
  residency: "KSA",
  vatNumber: "399999999900003",
  idScheme: "CRN",
  idNumber: "1010101010",
  legalNameEn: "Example Supplier",
  legalNameAr: "مورد تجريبي",
  streetEn: "Example Street",
  streetAr: "شارع تجريبي",
  buildingNumber: "1234",
  plotIdentification: "5678",
  districtEn: "Example District",
  districtAr: "حي تجريبي",
  cityEn: "Riyadh",
  cityAr: "الرياض",
  postalZone: "12345",
  countryCode: "SA",
  businessCategory: "Retail",
  branchName: "Head office",
  paymentTerms: "Net 30",
  bankDetails: "Example Bank",
  footerNote: "Thank you",
};
const connect = { environment: "SIMULATION", otp: OTP };
const signedIn = (userId: string, role: string) => ({
  session: { user: { id: userId, role } },
  userId,
  userRole: role,
  seller: { id: "cseller0001", userId: "cowner0001" },
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.authorize.mockResolvedValue(signedIn("cowner0001", "SELLER_OWNER"));
  mocks.rateLimit.mockResolvedValue({ ok: true });
  mocks.save.mockResolvedValue({ issues: [], noteIds: [] });
  mocks.start.mockResolvedValue({ status: "ACTIVE", unit: { lastError: null }, renewal: null });
  mocks.resume.mockResolvedValue({ status: "ACTIVE", unit: { lastError: null }, renewal: null });
  mocks.disconnect.mockResolvedValue(undefined);
  mocks.submit.mockResolvedValue("REPORTED");
});

const everyAction = [
  () => saveProfileAction({}, form(profile)),
  () => connectUnitAction({}, form(connect)),
  () => resumeUnitAction({}, form(connect)),
  () => disconnectUnitAction({}, form(connect)),
];
const noServiceCalls = () => {
  for (const service of [mocks.save, mocks.start, mocks.resume, mocks.disconnect]) expect(service).not.toHaveBeenCalled();
};

describe("who may change the tax profile and the signing unit", () => {
  it("refuses staff without settings.manage on the server", async () => {
    mocks.authorize.mockRejectedValue(new Error("Seller permission required: settings.manage"));
    for (const action of everyAction) expect(await action()).toEqual({ error: "errors.permission" });
    expect(mocks.authorize).toHaveBeenCalledWith("settings.manage");
    noServiceCalls();
  });

  it("refuses a platform session on every action", async () => {
    mocks.authorize.mockResolvedValue({ ...signedIn("cowner0001", "SELLER_OWNER"), session: { user: { id: "cadmin00001", role: "ADMIN" } } });
    for (const action of everyAction) expect(await action()).toEqual({ error: "errors.permission" });
    noServiceCalls();
  });

  it("keeps the signing unit for the account owner, even from staff with settings.manage", async () => {
    mocks.authorize.mockResolvedValue(signedIn("cstaff00001", "SELLER_STAFF"));
    for (const action of everyAction.slice(1)) expect(await action()).toEqual({ error: "errors.ownerOnly" });
    noServiceCalls();
    expect(await saveProfileAction({}, form(profile))).toHaveProperty("ok");
  });
});

describe("saving the tax profile", () => {
  it("takes the supplier and the actor from the session and passes only known fields", async () => {
    await saveProfileAction({}, form({ ...profile, supplierKey: "PLATFORM", actorId: "foreign", logoUrl: "https://example.test/logo.png", thirdPartyAccepted: "on" }));
    const [supplierKey, input, actorId] = mocks.save.mock.calls[0]!;
    expect([supplierKey, actorId]).toEqual(["cseller0001", "cowner0001"]);
    expect(input).toEqual({ ...profile, additionalStreet: "", region: "", autoIssueSimplified: false, thirdPartyAccepted: true });
    expect(input).not.toHaveProperty("logoUrl");
  });

  it("records a cleared agreement as withdrawn", async () => {
    await saveProfileAction({}, form(profile));
    expect(mocks.save.mock.calls[0]![1]).toMatchObject({ thirdPartyAccepted: false });
  });

  it("sends the credit notes that the consent released", async () => {
    mocks.save.mockResolvedValue({ issues: [], noteIds: ["doc-1", "doc-2"] });
    mocks.submit.mockRejectedValueOnce(new Error("network"));
    expect(await saveProfileAction({}, form(profile))).toEqual({ ok: "profile.saved" });
    expect(mocks.submit.mock.calls).toEqual([
      ["doc-1", { actor: { actorId: "cowner0001", supplierKey: "cseller0001" } }],
      ["doc-2", { actor: { actorId: "cowner0001", supplierKey: "cseller0001" } }],
    ]);
  });

  it("says what is still missing after saving", async () => {
    mocks.save.mockResolvedValue({ issues: [{ field: "buildingNumber", message: "Must be 4 digits" }], noteIds: [] });
    expect(await saveProfileAction({}, form(profile))).toEqual({ ok: "profile.savedIncomplete {\"count\":1}" });
  });

  it("rejects an unknown VAT status before saving", async () => {
    expect(await saveProfileAction({}, form({ ...profile, vatStatus: "MAYBE" }))).toEqual({ error: "errors.invalid" });
    noServiceCalls();
  });
});

describe("the one-time code", () => {
  const nowhere = (result: unknown) => {
    expect(JSON.stringify(result)).not.toContain(OTP);
    expect(JSON.stringify(mocks.log.mock.calls)).not.toContain(OTP);
  };

  it("connects with the session's supplier and owner and is never echoed back", async () => {
    const result = await connectUnitAction({}, form({ ...connect, supplierKey: "PLATFORM", actorId: "foreign" }));
    expect(mocks.start).toHaveBeenCalledWith({ supplierKey: "cseller0001", environment: "SIMULATION", actorId: "cowner0001", otp: OTP, replaceActive: false });
    expect(result).toEqual({ ok: "unit.connected" });
    nowhere(result);
  });

  it("passes the confirmed replacement of an active unit", async () => {
    await connectUnitAction({}, form({ ...connect, replaceActive: "on" }));
    expect(mocks.start.mock.calls[0]![0]).toMatchObject({ replaceActive: true });
  });

  it("is not repeated in a refusal from the service", async () => {
    mocks.start.mockRejectedValue(new ZatcaError("CONFLICT", "This unit is active; confirm that it should be replaced"));
    const result = await connectUnitAction({}, form(connect));
    expect(result.error).toBeTruthy();
    nowhere(result);
  });

  it("is not repeated when something unexpected fails", async () => {
    mocks.start.mockRejectedValue(new Error(`request failed for ${OTP}`));
    const result = await connectUnitAction({}, form(connect));
    expect(result).toEqual({ error: "errors.failed" });
    expect(mocks.log).toHaveBeenCalled();
    nowhere(result);
  });

  it("is refused without being sent when it is not 6 digits", async () => {
    const result = await connectUnitAction({}, form({ ...connect, otp: "48291" }));
    expect(result.error).toBeTruthy();
    expect(JSON.stringify(result)).not.toContain("48291");
    noServiceCalls();
  });

  it("is limited per supplier", async () => {
    mocks.rateLimit.mockResolvedValue({ ok: false });
    expect(await connectUnitAction({}, form(connect))).toEqual({ error: "errors.rateLimited" });
    expect(mocks.rateLimit).toHaveBeenCalledWith({ name: "zatca-onboarding" }, "cseller0001");
    noServiceCalls();
  });

  it("limits resuming with the same budget", async () => {
    mocks.rateLimit.mockResolvedValue({ ok: false });
    expect(await resumeUnitAction({}, form(connect))).toEqual({ error: "errors.rateLimited" });
    expect(mocks.rateLimit).toHaveBeenCalledWith({ name: "zatca-onboarding" }, "cseller0001");
    noServiceCalls();
  });

  it("reports why the run stopped", async () => {
    mocks.start.mockResolvedValue({ status: "COMPLIANCE_ISSUED", unit: { lastError: "Something new from the authority" }, renewal: null });
    const result = await connectUnitAction({}, form(connect));
    expect(result.error).toContain("Something new from the authority");
    nowhere(result);
  });
});

describe("resuming and disconnecting", () => {
  it("names the session's supplier", async () => {
    await resumeUnitAction({}, form(connect));
    await disconnectUnitAction({}, form(connect));
    const ref = { supplierKey: "cseller0001", environment: "SIMULATION", actorId: "cowner0001" };
    expect(mocks.resume).toHaveBeenCalledWith(ref);
    expect(mocks.disconnect).toHaveBeenCalledWith(ref);
  });

  it("refuses an unknown environment", async () => {
    expect(await resumeUnitAction({}, form({ environment: "LIVE" }))).toEqual({ error: "errors.invalid" });
    noServiceCalls();
  });
});
