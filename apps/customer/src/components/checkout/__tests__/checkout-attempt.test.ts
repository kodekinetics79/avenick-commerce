import { describe, expect, it } from "vitest";
import { loadStoredCheckoutAttempt, serializeCheckoutDraft } from "../checkout-attempt";

const address = { label: "Home", line1: "1 Street", city: "Dubai", country: "AE" };

describe("user-scoped checkout attempt storage", () => {
  it("returns the attempt only for its owning identity", () => {
    const raw = serializeCheckoutDraft({
      ownerId: "user_a",
      idempotencyKey: "11111111-1111-4111-8111-111111111111",
      address,
      paymentMethod: "BANK_TRANSFER",
      couponCode: "",
      attemptSignature: "intent-a",
    });
    const owned = loadStoredCheckoutAttempt(raw, "user_a");
    expect(owned?.idempotencyKey).toBe("11111111-1111-4111-8111-111111111111");
    expect(owned?.address).toEqual(address);

    const foreign = loadStoredCheckoutAttempt(raw, "user_b");
    expect(foreign).toBeNull();
  });

  it("refuses the unversioned legacy draft and corrupt JSON", () => {
    expect(loadStoredCheckoutAttempt(JSON.stringify({ address, paymentMethod: "MOCK", couponCode: "" }), "user_a")).toBeNull();
    expect(loadStoredCheckoutAttempt("{not-json", "user_a")).toBeNull();
    expect(loadStoredCheckoutAttempt(null, "user_a")).toBeNull();
  });

  it("keeps a null-key guest attempt scoping distinct from signed-in reuse", () => {
    const guest = serializeCheckoutDraft({
      ownerId: null,
      idempotencyKey: null,
      address,
      paymentMethod: "",
      couponCode: "",
      attemptSignature: null,
    });
    expect(loadStoredCheckoutAttempt(guest, null)).not.toBeNull();
    expect(loadStoredCheckoutAttempt(guest, "user_c")).toBeNull();
  });
});
