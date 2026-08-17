import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("B2B purchase-order conversion safety gate", () => {
  it("rejects order conversion before mutation and exposes no client action", () => {
    const route = readFileSync(resolve(process.cwd(), "src/app/api/b2b/purchase-orders/[id]/route.ts"), "utf8");
    const actions = readFileSync(resolve(process.cwd(), "src/app/b2b/purchase-orders/actions.ts"), "utf8");
    const page = readFileSync(resolve(process.cwd(), "src/app/b2b/purchase-orders/page.tsx"), "utf8");

    expect(route).toContain('if (parsed.data.action === "order")');
    expect(route).toContain('status: 409');
    expect(route).not.toContain("tx.order.create");
    expect(route).not.toContain("tx.taxInvoice.create");
    expect(actions).not.toContain("markOrdered");
    expect(page).not.toContain("Place order");
  });
});
