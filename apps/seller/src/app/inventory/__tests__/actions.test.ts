import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  owned: vi.fn(),
  adjust: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireSellerActionPermission: mocks.authorize }));
vi.mock("@avenick/database", () => ({
  db: { inventoryStock: { findFirst: mocks.owned } },
  adjustInventory: mocks.adjust,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    const error = new Error(`REDIRECT:${url}`) as Error & { digest: string };
    error.digest = `NEXT_REDIRECT;replace;${url};307;`;
    throw error;
  },
}));

import { adjustSellerStockAction, type SellerStockActionState } from "../actions";

const stockId = "cabcdefghijklmnopqrstuvwx";
const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.authorize.mockResolvedValue({ seller: { id: "seller-a" }, userId: "owner-a" });
  mocks.owned.mockResolvedValue({ id: stockId });
});

describe("inventory adjustment boundary", () => {
  it("allows correction of an existing on-hand row above the movement ceiling", async () => {
    mocks.adjust.mockResolvedValue(9_999_999);
    await expect(
      adjustSellerStockAction(
        stockId,
        null,
        form({ expectedQty: "11000000", quantity: "9999999", type: "ADJUSTMENT" }),
      ),
    ).resolves.toEqual({ saved: true } satisfies SellerStockActionState);
    expect(mocks.adjust).toHaveBeenCalledWith(
      stockId,
      9_999_999,
      "ADJUSTMENT",
      "owner-a",
      undefined,
      undefined,
      11_000_000,
    );
  });

  it("still bounds the movement or absolute quantity itself", async () => {
    await expect(
      adjustSellerStockAction(stockId, null, form({ expectedQty: "10", quantity: "10000001", type: "IN" })),
    ).resolves.toEqual({ error: "invalid" });
    expect(mocks.adjust).not.toHaveBeenCalled();
  });

  it.each(["", "   "])("refuses an empty quantity (%j) instead of reading it as zero", async (quantity) => {
    await expect(
      adjustSellerStockAction(stockId, null, form({ expectedQty: "10", quantity, type: "ADJUSTMENT" })),
    ).resolves.toEqual({ error: "invalid" });
    expect(mocks.adjust).not.toHaveBeenCalled();
  });

  it("redacts unexpected persistence diagnostics and preserves current-seller refusals", async () => {
    mocks.adjust.mockRejectedValue(new Error("Prisma failed at private-db.internal with secret"));
    await expect(
      adjustSellerStockAction(stockId, null, form({ expectedQty: "10", quantity: "2", type: "IN" })),
    ).resolves.toEqual({ error: "unknown" });

    mocks.adjust.mockRejectedValue(new Error("Current seller permission required: inventory.manage"));
    await expect(
      adjustSellerStockAction(stockId, null, form({ expectedQty: "10", quantity: "2", type: "IN" })),
    ).resolves.toEqual({ error: "unknown" });
  });
});
