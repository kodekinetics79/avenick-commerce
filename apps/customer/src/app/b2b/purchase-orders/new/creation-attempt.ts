/** A submission identity outlives its component. Storage errors stop submission:
 * falling back to a fresh in-memory key after a lost response could duplicate it.
 * Callers scope by authenticated owner (and company), and supply canonical intent.
 */
export function readCreationAttempt(scope: string) {
  const storageKey = `avenick-creation-attempt-v1:${scope}`;
  const raw = sessionStorage.getItem(storageKey);
  if (!raw) return null;
  const stored = JSON.parse(raw) as { signature?: unknown; key?: unknown };
  if (typeof stored.signature !== "string" || typeof stored.key !== "string"
    || !/^[a-zA-Z0-9-]{1,128}$/.test(stored.key)) throw new Error("Invalid saved creation attempt");
  return { key: stored.key, signature: stored.signature, storageKey };
}

export function creationAttempt(scope: string, signature: string) {
  const stored = readCreationAttempt(scope);
  if (stored?.signature === signature) return stored;
  const storageKey = `avenick-creation-attempt-v1:${scope}`;
  const key = crypto.randomUUID();
  sessionStorage.setItem(storageKey, JSON.stringify({ signature, key }));
  return { key, storageKey };
}

export function finishCreationAttempt(attempt: { key: string; storageKey: string }) {
  // Do not erase a newer intent if the user edited while an old response arrived.
  try {
    const raw = sessionStorage.getItem(attempt.storageKey);
    if (raw && JSON.parse(raw).key === attempt.key) sessionStorage.removeItem(attempt.storageKey);
  } catch { /* A confirmed result is still successful; retain the retry identity. */ }
}
