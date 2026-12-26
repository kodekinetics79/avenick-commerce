import { describe, expect, it, vi } from "vitest";
import { claimCommerceStorage, COMMERCE_OWNER_KEY } from "../commerce-storage-scope";

function memoryStorage(initial?: string) {
  const values = new Map<string, string>();
  if (initial !== undefined) values.set(COMMERCE_OWNER_KEY, initial);
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    value: () => values.get(COMMERCE_OWNER_KEY),
  };
}

describe("commerce browser-storage ownership", () => {
  it("clears legacy unscoped state before claiming it", () => {
    const storage = memoryStorage();
    const clear = vi.fn();
    expect(claimCommerceStorage(storage, "user:a", clear)).toBeNull();
    expect(clear).toHaveBeenCalledOnce();
    expect(storage.value()).toBe("user:a");
  });

  it("keeps state for the same immutable user id", () => {
    const storage = memoryStorage("user:a");
    const clear = vi.fn();
    claimCommerceStorage(storage, "user:a", clear);
    expect(clear).not.toHaveBeenCalled();
  });

  it("adopts a guest basket once on sign-in and still clears between users", () => {
    const storage = memoryStorage("guest");
    const clear = vi.fn();
    claimCommerceStorage(storage, "user:a", clear);
    expect(clear).not.toHaveBeenCalled();
    expect(storage.value()).toBe("user:a");
    claimCommerceStorage(storage, "user:b", clear);
    expect(clear).toHaveBeenCalledOnce();
    expect(storage.value()).toBe("user:b");
  });

  it("clears when a signed-in owner returns to guest", () => {
    const storage = memoryStorage("user:a");
    const clear = vi.fn();
    claimCommerceStorage(storage, "guest", clear);
    expect(clear).toHaveBeenCalledOnce();
  });
});
