/**
 * The schema.org payloads the storefront publishes, as pure functions of facts
 * it already holds. json-ld.tsx explains what is deliberately never published
 * (no Product, Offer, rating or review markup).
 *
 * Every URL is absolute and built from the deployment's own origin. The callers
 * pass selfOrigin() and publish nothing when it is null, the same rule the
 * canonical and the sitemap follow.
 */

/**
 * The site's name and its publisher.
 *
 * No SearchAction. It fed the sitelinks search box, which Google retired in
 * late 2024, so the markup would describe a feature no engine still renders.
 */
export function siteIdentity(
  origin: string,
  name: string,
  logoPath: string,
  verifiedProfileUrls: string[] = [],
): Array<Record<string, unknown>> {
  const url = new URL("/", origin).href;
  return [
    {
      "@type": "WebSite",
      name,
      url,
      inLanguage: ["en", "ar"],
      description: "Industrial B2B sourcing marketplace for the GCC.",
    },
    {
      "@type": "Organization",
      name,
      url,
      logo: new URL(logoPath, origin).href,
      description: "Industrial B2B sourcing marketplace for the GCC.",
      ...(verifiedProfileUrls.length > 0 ? { sameAs: verifiedProfileUrls } : {}),
      areaServed: [
        "Bahrain",
        "Kuwait",
        "Oman",
        "Qatar",
        "Saudi Arabia",
        "United Arab Emirates",
      ].map((country) => ({ "@type": "Country", name: country })),
      knowsAbout: [
        "industrial supplies",
        "business procurement",
        "requests for quotation",
        "supplier sourcing",
      ],
    },
  ];
}

export interface Crumb {
  name: string;
  path: string;
}

/** The trail a page's visible breadcrumb draws, root first, in the same order and words. */
export function breadcrumbList(origin: string, crumbs: Crumb[]): Record<string, unknown> {
  return {
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((crumb, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: crumb.name,
      item: new URL(crumb.path, origin).href,
    })),
  };
}

export interface ProductOfferFacts {
  url: string;
  name: string;
  description: string;
  sku: string;
  image: string;
  brand?: string;
  price: number;
  currency: string;
  inStock: boolean;
}

/**
 * A purchasable product and its current public offer.
 *
 * The caller is responsible for the eligibility gate: this function receives
 * only a price, image and stock state already visible on the same public page.
 * Quote-only and unreviewed-image products never call it, so JSON-LD cannot
 * manufacture a merchant listing the storefront itself does not offer.
 */
export function productOffer(facts: ProductOfferFacts): Record<string, unknown> {
  return {
    "@type": "Product",
    name: facts.name,
    description: facts.description,
    sku: facts.sku,
    image: [facts.image],
    ...(facts.brand ? { brand: { "@type": "Brand", name: facts.brand } } : {}),
    offers: {
      "@type": "Offer",
      url: facts.url,
      price: facts.price,
      priceCurrency: facts.currency,
      availability: facts.inStock
        ? "https://schema.org/InStock"
        : "https://schema.org/OutOfStock",
    },
  };
}
