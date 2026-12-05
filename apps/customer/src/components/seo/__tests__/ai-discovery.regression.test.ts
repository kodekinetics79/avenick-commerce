import { describe, expect, it } from "vitest";
import { buildAiDiscovery } from "../ai-discovery";

describe("AI discovery map", () => {
  it("uses absolute canonical public URLs and states commerce limits", () => {
    const text = buildAiDiscovery("https://storefront.test");
    expect(text).toContain("https://storefront.test/products");
    expect(text).toContain("https://storefront.test/sitemap.xml");
    expect(text).toContain("Some products can be purchased directly; others require a quotation.");
    expect(text).toContain("Do not infer a price, stock level, certification, or delivery commitment");
    expect(text).not.toContain("/account");
    expect(text).not.toContain("/admin");
  });
});
