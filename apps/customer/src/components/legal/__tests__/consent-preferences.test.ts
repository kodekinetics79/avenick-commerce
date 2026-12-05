import { describe, expect, it } from "vitest";
import { allowsFunctionalStorage, CONSENT_KEY, readStorageConsent, saveStorageConsent } from "../consent-preferences";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
}

describe("browser storage consent", () => {
  it("fails closed until a current explicit choice exists", () => {
    const storage = memoryStorage();
    expect(readStorageConsent(storage)).toBeNull();
    expect(allowsFunctionalStorage(storage)).toBe(false);
    storage.setItem(CONSENT_KEY, JSON.stringify({ version: 0, choice: "functional" }));
    expect(allowsFunctionalStorage(storage)).toBe(false);
  });

  it("distinguishes essential-only from functional storage", () => {
    const storage = memoryStorage();
    saveStorageConsent(storage, "essential");
    expect(readStorageConsent(storage)).toBe("essential");
    expect(allowsFunctionalStorage(storage)).toBe(false);
    saveStorageConsent(storage, "functional");
    expect(allowsFunctionalStorage(storage)).toBe(true);
  });
});
