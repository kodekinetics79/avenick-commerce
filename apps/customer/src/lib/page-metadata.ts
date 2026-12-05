import type { Metadata } from "next";
import { selfOrigin } from "@avenick/utils/portal-config";

/**
 * The storefront's canonical address for a page, as a metadata fragment.
 *
 * WHY THERE WAS NONE. Not one route declared `alternates`, so every page had a
 * null canonical, and the storefront reaches the same content by several URLs:
 * /categories/<slug> and /products?category=<slug>, /products with ?sort and
 * ?page, and share links carrying tracking parameters. A search engine left to
 * choose picks one of those and splits the page's standing across the rest.
 *
 * WHY IT TAKES A PATH AND DROPS THE QUERY. A canonical names the page, not the
 * visit. The path is kept because it IS the page; the query string is what
 * creates the duplicates, so no caller can pass one through by accident.
 *
 * WHY THE URL IS ABSOLUTE HERE AND NOT LEFT TO metadataBase. Next 14.2 resolves
 * a relative canonical against metadataBase only when there is one; without it,
 * the relative path is published as it is (resolve-url.js,
 * resolveAbsoluteUrlWithPathname). The root layout sets metadataBase only when
 * selfOrigin() knows this deployment's address, so a relative canonical on an
 * unconfigured deployment would be a bare path with no host. (The localhost
 * fallback in that file applies to share-card images, not to canonicals.)
 * selfOrigin() returns null rather than a guess, and on null this returns
 * nothing: no canonical is better than an incomplete one.
 *
 * Only `alternates` is returned, deliberately. A helper that also rebuilt
 * `openGraph` per page would replace the root's, and with it the image
 * opengraph-image.tsx attaches, so every adopting page would lose its share card.
 * The root layout leaves og:title and og:description for Next to fill from each
 * page's own title and description.
 */
export function canonicalFor(path: string): Pick<Metadata, "alternates"> {
  const origin = selfOrigin("customer");
  if (!origin) return {};
  const pathname = path.split(/[?#]/, 1)[0] || "/";
  return { alternates: { canonical: new URL(pathname.startsWith("/") ? pathname : `/${pathname}`, origin).href } };
}

/** Preserve listing identity and pagination while dropping tracking and presentation parameters. */
export function listingCanonicalFor(path: string, page: string | undefined, filters: { category?: string; brand?: string } = {}): Pick<Metadata, "alternates"> {
  const origin = selfOrigin("customer");
  if (!origin) return {};
  const url = new URL(path.split(/[?#]/, 1)[0] || "/products", origin);
  if (filters.category) url.searchParams.set("category", filters.category);
  if (filters.brand) url.searchParams.set("brand", filters.brand);
  const pageNumber = Number.parseInt(page ?? "1", 10);
  if (Number.isFinite(pageNumber) && pageNumber > 1) url.searchParams.set("page", String(pageNumber));
  return { alternates: { canonical: url.href } };
}

/**
 * For a page whose URL is made of the visitor's own words: search results.
 *
 * Any /search?q=<anything> answered an indexable 200 whose title and h1 repeat
 * the query, so the index could be filled with pages the storefront never chose
 * to publish. `follow` stays on because the results link to real product pages,
 * and those links are how a crawler should find them.
 *
 * This is a meta tag and not a robots.txt rule on purpose: a crawler that is
 * disallowed from a URL never fetches it, so it never reads the noindex, and a
 * disallowed URL that is linked from elsewhere can still be indexed by address.
 */
export const NOINDEX_FOLLOW: NonNullable<Metadata["robots"]> = { index: false, follow: true };
