import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("company return navigation", () => {
  it("publishes returns in the company workspace navigation", () => {
    expect(read("src/components/b2b/b2b-shell.tsx")).toContain(
      '{ href: "/b2b/returns", label: "nav.returns"',
    );
  });

  it("links company order history and delivered company orders to company returns", () => {
    const history = read("src/components/orders/order-history-page.tsx");
    const detail = read("src/app/orders/[id]/page.tsx");
    expect(history).toContain('scope === "company" ? "/b2b/returns" : "/returns"');
    expect(detail).toContain('isCompanyOrder ? "/b2b/returns" : "/returns"');
  });

  it("has a dedicated company returns page using company scope", () => {
    const page = read("src/app/b2b/returns/page.tsx");
    expect(page).toContain('scope: "company"');
  });
});
