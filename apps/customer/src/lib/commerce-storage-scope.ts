export const COMMERCE_OWNER_KEY = "avenick-commerce-owner";

/**
 * Binds browser-persisted commercial state to the immutable signed-in user id.
 * A missing marker is treated as untrusted legacy state and cleared once.
 */
export function claimCommerceStorage(
  storage: Pick<Storage, "getItem" | "setItem">,
  identity: string,
  clear: () => void,
) {
  const previous = storage.getItem(COMMERCE_OWNER_KEY);
  if (previous !== identity) clear();
  storage.setItem(COMMERCE_OWNER_KEY, identity);
  return previous;
}
