// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { sourcingGuides, findSourcingGuide } from "@/content/sourcing-guides";
import { guideArticle, guideFeed } from "../guide-discovery";
import { buildSitemap } from "../sitemap-entries";

describe("sourcing guide discovery", () => {
  it("publishes every guide in the sitemap even when the product database is unavailable", async () => {
    const urls = (await buildSitemap("https://shop.test", { categories: async () => { throw new Error("offline"); }, products: async () => [] })).map(item => item.url);
    expect(urls).toContain("https://shop.test/guides");
    for (const guide of sourcingGuides) expect(urls).toContain(`https://shop.test/guides/${guide.slug}`);
    expect(new Set(sourcingGuides.map(guide => guide.slug)).size).toBe(sourcingGuides.length);
    expect(findSourcingGuide("does-not-exist")).toBeUndefined();
  });

  it("describes the visible language and references without inventing authors or dates", () => {
    for (const guide of sourcingGuides) {
      const schema = guideArticle(guide, "ar", "https://shop.test", "Avenick");
      expect(schema.headline).toBe(guide.copy.ar.title);
      expect(schema.inLanguage).toBe("ar");
      expect(schema.citation).toEqual(guide.sources.map(source => source.url));
      expect(schema).not.toHaveProperty("datePublished");
      expect(schema).not.toHaveProperty("author");
      for (const locale of ["en", "ar"] as const) {
        const ids = guide.copy[locale].sections.map(section => section.id);
        expect(new Set(ids).size).toBe(ids.length);
        expect(ids).not.toContain("checklist");
      }
    }
  });

  it("serves well-formed RSS with escaped excerpts and canonical permalinks", () => {
    const guide = structuredClone(sourcingGuides[0]!);
    guide.copy.en.title = 'Parts & <special> "quotes"';
    const source = guideFeed([guide], "https://shop.test", "A & B");
    const document = new DOMParser().parseFromString(source, "text/xml");
    expect(document.querySelector("parsererror")).toBeNull();
    expect(document.querySelector("item title")?.textContent).toBe(guide.copy.en.title);
    expect(document.querySelector("item guid")?.textContent).toBe(`https://shop.test/guides/${guide.slug}`);
    expect(document.querySelector("channel language")?.textContent).toBe("en");
    expect(document.querySelector("pubDate")).toBeNull();
  });
});
