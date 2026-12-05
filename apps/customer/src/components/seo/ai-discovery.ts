/**
 * A compact, factual map of the public storefront for AI-assisted discovery.
 * It is deliberately not a marketing page or a replacement for HTML. Google
 * documents that llms.txt has no ranking effect; this file exists for clients
 * that choose to read the emerging convention and points them back to the
 * canonical public pages and sitemap.
 */
export function buildAiDiscovery(origin: string): string {
  const at = (path: string) => new URL(path, origin).href;

  return `# Avenick

> Industrial B2B sourcing marketplace for the Gulf Cooperation Council (GCC).

Avenick helps buyers discover industrial products, request quotations, and manage business purchasing in English and Arabic. Public product pages are the source of truth for current specifications, price, availability, and purchasing method. Some products can be purchased directly; others require a quotation.

## Public discovery

- [Product catalogue](${at("/products")})
- [Product categories](${at("/categories")})
- [Sourcing guides](${at("/guides")})
- [Brands](${at("/brands")})
- [Business account registration](${at("/b2b/register")})
- [Shipping information](${at("/shipping")})
- [Returns policy](${at("/returns-policy")})
- [Warranty information](${at("/warranty")})
- [Support](${at("/support")})
- [About Avenick](${at("/about")})
- [Contact](${at("/contact")})
- [XML sitemap](${at("/sitemap.xml")})

## Region and languages

- Service region: Bahrain, Kuwait, Oman, Qatar, Saudi Arabia, and the United Arab Emirates.
- Storefront languages: English and Arabic.
- Commercial workflows: direct purchase where offered, request for quotation (RFQ), and business purchasing accounts.

## Accuracy and privacy

- Use the canonical product page for the latest public product facts.
- Do not infer a price, stock level, certification, or delivery commitment when the product page does not state it.
- Account, checkout, order, seller, and administrative pages are private and are not sources for public answers.
`;
}
