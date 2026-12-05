import { describe, expect, it } from "vitest";
import { serializeJsonLd } from "../json-ld";
import { breadcrumbList, productOffer, siteIdentity } from "../structured-data";

const ORIGIN = "https://storefront.test";

/**
 * No page on the storefront carried structured data. These pin what the new
 * markup publishes, and the two ways it could go wrong: a catalogue string
 * closing the <script> it is inlined into, and a payload that claims more than
 * the page shows. Product offers are covered separately and must be built only
 * from the same price, stock and image facts visible on the product page.
 */
describe("structured data", () => {
  it("names the site and its publisher with absolute URLs, and nothing else", () => {
    const [website, organization] = siteIdentity(ORIGIN, "Storefront", "/apple-icon/512");
    expect(website).toMatchObject({
      "@type": "WebSite",
      name: "Storefront",
      url: `${ORIGIN}/`,
      inLanguage: ["en", "ar"],
      description: "Industrial B2B sourcing marketplace for the GCC.",
    });
    expect(organization).toMatchObject({
      "@type": "Organization",
      name: "Storefront",
      url: `${ORIGIN}/`,
      logo: `${ORIGIN}/apple-icon/512`,
      description: "Industrial B2B sourcing marketplace for the GCC.",
    });
    expect(organization.areaServed).toHaveLength(6);
    expect(organization.knowsAbout).toContain("requests for quotation");
    expect(website, "the retired sitelinks search box must not be advertised").not.toHaveProperty("potentialAction");
  });

  it("numbers a breadcrumb trail from 1, root first, as absolute URLs", () => {
    expect(
      breadcrumbList(ORIGIN, [
        { name: "All products", path: "/products" },
        { name: "Electrical", path: "/categories/electrical" },
        { name: "Cable glands", path: "/categories/cable-glands" },
      ]),
    ).toEqual({
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "All products", item: `${ORIGIN}/products` },
        { "@type": "ListItem", position: 2, name: "Electrical", item: `${ORIGIN}/categories/electrical` },
        { "@type": "ListItem", position: 3, name: "Cable glands", item: `${ORIGIN}/categories/cable-glands` },
      ],
    });
  });

  it("cannot be closed from inside by a catalogue string, and still parses back to the same data", () => {
    const hostile = "Glands</script><script>alert(1)</script>";
    const serialized = serializeJsonLd(breadcrumbList(ORIGIN, [{ name: hostile, path: "/categories/x" }]));
    expect(serialized).not.toContain("<");
    const parsed = JSON.parse(serialized);
    expect(parsed["@context"]).toBe("https://schema.org");
    expect(parsed.itemListElement[0].name).toBe(hostile);
  });

  it("publishes a purchasable product offer from visible commerce facts", () => {
    expect(
      productOffer({
        url: `${ORIGIN}/products/safety-boot`,
        name: "Steel Toe Safety Boot",
        description: "EN ISO 20345 S3 rated safety boot.",
        sku: "SAFETY-BOOT-42",
        image: `${ORIGIN}/images/safety-boot.png`,
        brand: "Honeywell",
        price: 299.25,
        currency: "AED",
        inStock: true,
      }),
    ).toEqual({
      "@type": "Product",
      name: "Steel Toe Safety Boot",
      description: "EN ISO 20345 S3 rated safety boot.",
      sku: "SAFETY-BOOT-42",
      image: [`${ORIGIN}/images/safety-boot.png`],
      brand: { "@type": "Brand", name: "Honeywell" },
      offers: {
        "@type": "Offer",
        url: `${ORIGIN}/products/safety-boot`,
        price: 299.25,
        priceCurrency: "AED",
        availability: "https://schema.org/InStock",
      },
    });
  });

  it("does not mix commerce claims into the site identity graph", () => {
    const serialized = serializeJsonLd({ "@graph": siteIdentity(ORIGIN, "Storefront", "/apple-icon/512") });
    expect(serialized).not.toMatch(/"@type":"(Product|Offer|AggregateOffer|AggregateRating|Review)"/);
  });

  it("links only the verified external organization profiles supplied by configuration", () => {
    const [, organization] = siteIdentity(
      ORIGIN,
      "Storefront",
      "/apple-icon/512",
      ["https://www.linkedin.com/company/avenick", "https://maps.app.goo.gl/avenick"],
    );
    expect(organization.sameAs).toEqual([
      "https://www.linkedin.com/company/avenick",
      "https://maps.app.goo.gl/avenick",
    ]);

    const [, withoutProfiles] = siteIdentity(ORIGIN, "Storefront", "/apple-icon/512", []);
    expect(withoutProfiles).not.toHaveProperty("sameAs");
  });
});
