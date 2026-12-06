/**
 * Prevent a manufacturer-hosted asset from being presented as another brand's
 * product. The pilot catalogue previously attached Mennekes product photos to
 * 3M, BG Nexus, and other rows; showing no photo is more trustworthy than
 * asserting the wrong physical item.
 *
 * This is an immediate publication gate, not a substitute for exact SKU/MPN
 * review. New manufacturer sources should be added only with an explicit brand
 * match and an auditable import mapping.
 */
export function isCatalogImageTrusted(
  url: string,
  brandName?: string | null,
  labels: Array<string | null | undefined> = [],
): boolean {
  const candidate = url.trim();
  if (!candidate) return false;

  const description = labels.filter(Boolean).join(" ").toLowerCase();
  if (description.includes("demo image") || description.includes("not the actual product")) {
    return false;
  }

  try {
    const parsed = new URL(candidate, "https://catalog.invalid");
    const hostname = parsed.hostname.toLowerCase();
    const brand = (brandName ?? "").trim().toLowerCase();

    // Placeholder services are seed/demo aids, not product photography. They
    // can also be blocked by a visitor's network, leaving a broken image icon.
    if (hostname === "placehold.co" || hostname.endsWith(".placehold.co")) {
      return false;
    }

    if (hostname === "www.mennekes.org" || hostname === "mennekes.org") {
      return brand.includes("mennekes");
    }

    return true;
  } catch {
    return false;
  }
}

export function trustedCatalogImages<
  T extends {
    url: string;
    altText?: string | null;
    altEn?: string | null;
    altAr?: string | null;
  },
>(images: T[], brandName?: string | null): T[] {
  return images.filter((image) =>
    isCatalogImageTrusted(image.url, brandName, [image.altText, image.altEn, image.altAr]),
  );
}

export type ReviewedManufacturerImage = {
  url: string;
  altEn: string;
  altAr: string;
  manufacturerPartNumber: string;
  sourcePage: string;
};

export type CatalogImageSource = {
  url: string;
  altText?: string | null;
  altEn?: string | null;
  altAr?: string | null;
  manufacturerPartNumber?: string | null;
  sourcePage?: string | null;
};

export type ManufacturerIdentity = {
  nameEn?: string | null;
  nameAr?: string | null;
  manufacturerPartNumber?: string | null;
  sourceSystem?: string | null;
};

const MANUFACTURER_SOURCE_HOSTS: Record<string, readonly string[]> = {
  "3m": ["3m.com", "www.3m.com"],
  "bg-nexus": ["bgnexus.com", "www.bgnexus.com"],
  mennekes: ["mennekes.org", "www.mennekes.org"],
};

const MANUFACTURER_NAME_ALIASES: Record<string, string> = {
  "bg nexus": "bg-nexus",
  "3m": "3m",
};

function manufacturerKey(value: string | null | undefined): string | null {
  const normalized = (value ?? "").trim().toLowerCase();
  if (!normalized) return null;
  return MANUFACTURER_NAME_ALIASES[normalized] ?? normalized.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function hostMatches(hostname: string, allowed: readonly string[]): boolean {
  return allowed.some((host) => hostname === host || hostname.endsWith(`.${host}`));
}

/**
 * A reviewed manufacturer image needs an exact product identity and official
 * source. The URL alone is not enough: a local copy can be correct while a
 * copied URL points at another item, and a visually similar item is still the
 * wrong claim. The caller therefore supplies the catalogue product and the
 * image row's own persisted provenance.
 */
export function isReviewedManufacturerImage(
  image: CatalogImageSource,
  product: ManufacturerIdentity,
  brandName?: string | null,
): boolean {
  const candidate = image.url.trim();
  const sourcePage = image.sourcePage?.trim();
  const imagePart = image.manufacturerPartNumber?.trim();
  const productPart = product.manufacturerPartNumber?.trim();
  if (!candidate || !sourcePage || !imagePart) return false;
  // Detail and metadata readers supply the product MPN and must match it. A
  // list query intentionally omits commercial metadata to preserve its privacy
  // boundary; there, the persisted image provenance itself is the attestation.
  if (productPart && imagePart.toUpperCase() !== productPart.toUpperCase()) return false;

  const brand = manufacturerKey(brandName ?? product.nameEn);
  if (!brand) return false;
  const allowedHosts = MANUFACTURER_SOURCE_HOSTS[brand];
  if (!allowedHosts) return false;

  try {
    const parsed = new URL(sourcePage);
    return parsed.protocol === "https:" && hostMatches(parsed.hostname.toLowerCase(), allowedHosts);
  } catch {
    return false;
  }
}

/**
 * Select only exact, reviewed manufacturer images. A seller upload remains
 * eligible through the ordinary trust gate; it does not inherit manufacturer
 * provenance merely because it is stored on our CDN.
 */
export function reviewedCatalogImages<T extends CatalogImageSource>(
  images: T[],
  product: ManufacturerIdentity,
  brandName?: string | null,
): T[] {
  return images.filter((image) =>
    isReviewedManufacturerImage(image, product, brandName)
    && isCatalogImageTrusted(image.url, brandName ?? product.nameEn, [image.altText, image.altEn, image.altAr]),
  );
}

export function catalogImagesForProduct<T extends CatalogImageSource>(
  images: T[],
  product: ManufacturerIdentity,
  brandName?: string | null,
): T[] {
  const reviewed = reviewedCatalogImages(images, product, brandName);
  if (reviewed.length > 0) return reviewed;
  return trustedCatalogImages(images, brandName ?? product.nameEn);
}
