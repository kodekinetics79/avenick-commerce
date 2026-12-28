/**
 * One checkout attempt is one immutable order intent.
 *
 * The idempotency key is the server's deduplication boundary, so it must
 * survive the component that raised it: a lost response followed by a reload
 * re-renders the form with an empty attempt key, which would let the same
 * persisted cart be charged twice. The key lives in the same session-scoped
 * draft as the address, is bound to the signed-in user (or the explicit guest
 * identity), and is validated on read. A draft written by another account is
 * not visible to this one, and the unversioned legacy shape is treated as
 * untrusted rather than adopted.
 */
export interface StoredCheckoutDraft {
  v: 1;
  owner: string | null;
  idempotencyKey: string | null;
  /** Intent the key was minted under; reload-time intent check below. */
  attemptSignature?: string | null;
  address: {
    label: string;
    line1: string;
    city: string;
    country: string;
  };
  paymentMethod: string;
  couponCode: string;
}

export interface StoredCheckoutAttempt {
  address: StoredCheckoutDraft["address"];
  paymentMethod: string;
  couponCode: string;
  idempotencyKey: string | null;
  attemptSignature: string | null;
}

/** The fields the server's order fingerprint covers for this form. */
export interface CheckoutIntentInput {
  items: Array<{ productId: string; variantId?: string | null; quantity: number }>;
  currency: string;
  paymentMethod: string;
  couponCode: string;
  shippingAddress: StoredCheckoutDraft["address"];
}

/** Stable client-side intent identity. Changing any field changes the attempt. */
export function checkoutIntentSignature(input: CheckoutIntentInput): string {
  const lines = input.items
    .map((item) => `${item.productId}::${item.variantId ?? ""}::${item.quantity}`)
    .sort()
    .join("|");
  return JSON.stringify({
    lines,
    currency: input.currency,
    paymentMethod: input.paymentMethod,
    couponCode: input.couponCode,
    address: input.shippingAddress,
  });
}

export function serializeCheckoutDraft(input: {
  ownerId: string | null;
  idempotencyKey: string | null;
  address: StoredCheckoutDraft["address"];
  paymentMethod: string;
  couponCode: string;
  attemptSignature: string | null;
}): string {
  const draft: StoredCheckoutDraft = {
    v: 1,
    owner: input.ownerId,
    idempotencyKey: input.idempotencyKey,
    address: {
      label: input.address.label,
      line1: input.address.line1,
      city: input.address.city,
      country: input.address.country,
    },
    paymentMethod: input.paymentMethod,
    couponCode: input.couponCode,
    attemptSignature: input.attemptSignature,
  };
  return JSON.stringify(draft);
}

export function loadStoredCheckoutAttempt(
  raw: string | null,
  ownerId: string | null,
): StoredCheckoutAttempt | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const draft = parsed as Partial<StoredCheckoutDraft> | null;
  if (!draft || draft.v !== 1) return null;
  const address = draft.address;
  if (
    !address ||
    typeof address.label !== "string" ||
    typeof address.line1 !== "string" ||
    typeof address.city !== "string" ||
    typeof address.country !== "string"
  ) {
    return null;
  }
  if (draft.owner !== ownerId) return null;
  const idempotencyKey =
    typeof draft.idempotencyKey === "string" && draft.idempotencyKey
      ? draft.idempotencyKey
      : null;
  return {
    address: { label: address.label, line1: address.line1, city: address.city, country: address.country },
    paymentMethod: typeof draft.paymentMethod === "string" ? draft.paymentMethod : "",
    couponCode: typeof draft.couponCode === "string" ? draft.couponCode : "",
    idempotencyKey,
    attemptSignature: typeof draft.attemptSignature === "string" ? draft.attemptSignature : null,
  };
}
