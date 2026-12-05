export const CONSENT_KEY = "avenick.storage-consent.v1";
export const CONSENT_VERSION = 1;

export type StorageConsentChoice = "essential" | "functional";

export interface ConsentStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function readStorageConsent(storage: Pick<ConsentStorage, "getItem"> | null): StorageConsentChoice | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(CONSENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { version?: unknown; choice?: unknown };
    if (parsed.version !== CONSENT_VERSION) return null;
    return parsed.choice === "essential" || parsed.choice === "functional" ? parsed.choice : null;
  } catch {
    return null;
  }
}

export function saveStorageConsent(storage: Pick<ConsentStorage, "setItem">, choice: StorageConsentChoice): void {
  storage.setItem(CONSENT_KEY, JSON.stringify({ version: CONSENT_VERSION, choice }));
}

export function allowsFunctionalStorage(storage: Pick<ConsentStorage, "getItem"> | null): boolean {
  return readStorageConsent(storage) === "functional";
}
