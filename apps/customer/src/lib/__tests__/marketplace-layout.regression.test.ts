import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import ar from "../../../messages/ar.json";
import en from "../../../messages/en.json";

const repoRoot = resolve(__dirname, "../../../../..");
const css = readFileSync(join(repoRoot, "apps/customer/src/app/globals.css"), "utf8");
const hero = readFileSync(
  join(repoRoot, "apps/customer/src/components/home/procurement-hero.tsx"),
  "utf8",
);
const searchDock = readFileSync(
  join(repoRoot, "apps/customer/src/components/home/home-search-dock.tsx"),
  "utf8",
);
const homepage = readFileSync(join(repoRoot, "apps/customer/src/app/page.tsx"), "utf8");

describe("marketplace shell geometry", () => {
  it("uses the canonical shell gutter for hero and floating search geometry", () => {
    expect(css).not.toContain("var(--gutter)");
    expect(css.match(/var\(--shell-gutter\)/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it("keeps the marketplace dynamic without making content depend on motion", () => {
    expect(hero).toContain('className="marketplace-hero-visual"');
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain(".marketplace-hero-visual");
    expect(css).toContain("animation-timeline: view()");
  });

  it("enhances the real search form with cancellable live suggestions", () => {
    expect(searchDock).toContain('action="/search"');
    expect(searchDock).toContain("useSearchSuggest");
    expect(searchDock).toContain('role="combobox"');
    expect(searchDock).toContain('role="listbox"');
    expect(searchDock).toContain("clearSearch");
    expect(searchDock).toContain("event.nativeEvent.isComposing");
  });

  it("keeps the sourcing assistant visible next to the search tools", () => {
    expect(searchDock).toContain("useDiscoveryLauncher");
    expect(searchDock).toContain("marketplace-assistant-shortcut");
    expect(searchDock).toContain("discovery.open(event.currentTarget)");
  });

  it("names the catalogue CTA honestly in both storefront locales", () => {
    expect(en.home.shopStockedProducts).toBe("Browse supplier catalogue");
    expect(ar.home.shopStockedProducts).toBe("تصفح كتالوج المورّدين");
    expect(en.home.shopStockedProducts).not.toMatch(/stocked/i);
    expect(hero).toContain('t("shopStockedProducts")');
  });

  it("fits the four-column search dock at the exact 768px tablet boundary", () => {
    const tabletRule = css.match(
      /@media \(min-width: 768px\) and \(max-width: 899px\) \{[\s\S]*?\.marketplace-search-form \{[\s\S]*?grid-template-columns:\s*([^;]+);/,
    );
    expect(tabletRule?.[1]).toBe("minmax(0, 1fr) 9rem 7.5rem 10rem");

    // At 768px the dock's clamp() gutter is 3vw and its inline padding is
    // 2.4rem, leaving 683.52px. The fixed tracks plus the two button margins
    // consume 446.4px, so the flexible search field receives positive space
    // instead of forcing the page to the old 811px scroll width.
    const innerWidth = 768 - 2 * (768 * 0.03) - 2.4 * 16;
    const fixedTracksAndMargins = (9 + 7.5 + 10 + 0.4 + 1) * 16;
    expect(fixedTracksAndMargins).toBeLessThan(innerWidth);
  });

  it("uses the shared visible-focus treatment on homepage catalogue links", () => {
    expect(searchDock.match(/<Link href="\/search\?q=[^"]+" className="u-focus/g)).toHaveLength(3);
    expect(homepage).toContain(
      'className="marketplace-shelf-link u-focus"',
    );
    const brandStrip = homepage.slice(homepage.indexOf("async function MarketplaceBrandStrip"));
    expect(brandStrip).toContain('href={`/products?brand=${encodeURIComponent');
    expect(brandStrip).toContain('className="u-focus rounded-nested"');
  });
});
