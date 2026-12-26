export const COMMERCE_OWNER_KEY = "avenick-commerce-owner";

/**
 * Binds browser-persisted commercial state to the immutable signed-in user id.
 * A missing marker is untrusted legacy state and is cleared. A deliberate guest
 * basket is adopted when that guest signs in, so the line that prompted sign-in
 * survives checkout; a switch from one user to another still clears.
 */
export function claimCommerceStorage(
  storage: Pick<Storage, "getItem" | "setItem">,
  identity: string,
  clear: () => void,
) {
  const previous = storage.getItem(COMMERCE_OWNER_KEY);
  const adoptingGuestBasket = previous === "guest" && identity.startsWith("user:");
  if (previous !== identity && !adoptingGuestBasket) clear();
  storage.setItem(COMMERCE_OWNER_KEY, identity);
  return previous;
}
