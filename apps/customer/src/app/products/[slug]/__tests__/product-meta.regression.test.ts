import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findFirst: vi.fn(), selfOrigin: vi.fn((): string | null => "https://shop.example") }));

vi.mock("@avenick/database", () => ({
  db: { product: { findFirst: mocks.findFirst } },
  PUBLIC_CATALOG_SELLER: { is: { deletedAt: null, status: "ACTIVE" } },
}));

// The canonical is absolute and comes from this deployment's origin, so the
// origin is stated here rather than inherited from whatever the test process has.
vi.mock("@avenick/utils/portal-config", () => ({ selfOrigin: mocks.selfOrigin }));

import {
  isUnservable,
  productMetadata,
  productStructuredData,
  readProductMeta,
  readProductSeoOffer,
  SITE_SHARE_CARD,
  type ProductMeta,
} from "../product-meta";

/**
 * A product page has a head of its own, and a slug that names nothing is a 404.
 *
 * THE DEFECT. /products/[slug] is a client page that fetches on mount, so it
 * could export no metadata: every product in the catalogue was titled with the
 * bare platform name, carried the site description and share card, and had no
 * canonical. The server HTML contained the product's name zero times. And
 * /products/<anything> answered 200 — the not-found plate and its noindex
 * arrived only after hydration — while /api/products/<same> said 404.
 *
 * What these hold: the lean read uses the API's row rule and selects no price,
 * stock or rating; a missing or non-ACTIVE product is unservable (the layout
 * turns that into notFound() before anything streams); a listing that is not
 * publicly discoverable is NOT a 404 — the layout cannot see ?b2b=true, which
 * legitimately serves it to company members — but its head says nothing about
 * it; and a discoverable product's head is built from its own fields only.
 */

// A block body on purpose: vitest runs a function RETURNED from beforeEach as
// that test's teardown, and mockReset() returns the mock itself.
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_DEFAULT_CURRENCY", "AED");
  mocks.findFirst.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

const product: ProductMeta = {
  slug: "pilot-3m-itm-004049-aabf56f5",
  status: "ACTIVE",
  isPubliclyDiscoverable: true,
  nameEn: "Wire & Cable Lubricants",
  nameAr: "مزلقات الأسلاك والكابلات",
  descriptionEn: "A clear, low-friction gel for pulling cable through conduit.",
  descriptionAr: "هلام شفاف منخفض الاحتكاك لسحب الكابلات عبر المواسير.",
  sku: "ITM-004049",
  brand: { nameEn: "3M", nameAr: null },
  images: [{
    url: "https://images.test/wcl.png",
    altEn: "Gel tub",
    altAr: null,
    manufacturerPartNumber: "WCL-1",
    sourcePage: "https://www.3m.com/3M/en_US/p/d/v0000000/",
  }],
  commercialMetadata: { manufacturerPartNumber: "WCL-1", sourceSystem: "CLIENT_PILOT_CATALOG" },
};

const describeFallback = ({ name, brand, sku }: { name: string; brand: string; sku: string }) =>
  `fallback:${name}|${brand}|${sku}`;
const build = (overrides: Partial<ProductMeta> = {}, locale: "en" | "ar" = "en") =>
  productMetadata({ ...product, ...overrides }, { locale, siteName: "Platform", describe: describeFallback });

describe("readProductMeta", () => {
  it("reads by the API's row rule and selects nothing a head must not say", async () => {
    mocks.findFirst.mockResolvedValue(product);
    expect(await readProductMeta("pilot-3m-itm-004049-aabf56f5")).toEqual({ kind: "found", product });
    const { where, select } = mocks.findFirst.mock.calls[0]![0];
    expect(where).toEqual({
      slug: "pilot-3m-itm-004049-aabf56f5",
      deletedAt: null,
      seller: { is: { deletedAt: null, status: "ACTIVE" } },
    });
    expect(select.commercialMetadata).toEqual({
      select: { manufacturerPartNumber: true, sourceSystem: true },
    });
    for (const forbidden of ["prices", "inventory", "reviews", "variants", "rating"]) {
      expect(select).not.toHaveProperty(forbidden);
    }
  });

  it("tells a missing row apart from a failed read", async () => {
    mocks.findFirst.mockResolvedValue(null);
    expect(await readProductMeta("nothing")).toEqual({ kind: "missing" });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.findFirst.mockRejectedValue(new Error("connection reset"));
    expect(await readProductMeta("anything")).toEqual({ kind: "unknown" });
    consoleError.mockRestore();
  });
});

describe("readProductSeoOffer", () => {
  const offerSource = (overrides: Record<string, unknown> = {}) => ({
    moq: 2,
    prices: [{ price: 285, vatRate: 5, minQty: 1, maxQty: null }],
    inventory: [{ qty: 3, reservedQty: 1 }],
    variants: [],
    ...overrides,
  });

  it("derives the public VAT-inclusive price and stock state at the default quantity", async () => {
    mocks.findFirst.mockResolvedValue(offerSource());
    await expect(readProductSeoOffer(product.slug)).resolves.toEqual({ price: 299.25, currency: "AED", inStock: true });
    const { where, select } = mocks.findFirst.mock.calls[0]![0];
    expect(where).toMatchObject({ status: "ACTIVE", isPubliclyDiscoverable: true, isB2CEnabled: true });
    expect(select.prices.where).toMatchObject({ type: "B2C", currency: "AED", isActive: true, variantId: null });
    expect(select.inventory.where).toEqual({ variantId: null });
    expect(select.variants.where).toEqual({ isActive: true });
    expect(select).not.toHaveProperty("commercialMetadata");
  });

  it("uses the highest applicable tier at MOQ and respects the tier's upper bound", async () => {
    mocks.findFirst.mockResolvedValue(offerSource({
      moq: 10,
      prices: [
        { price: 200, vatRate: 5, minQty: 1, maxQty: 5 },
        { price: 100, vatRate: 5, minQty: 1, maxQty: null },
        { price: 80, vatRate: 5, minQty: 10, maxQty: 20 },
        { price: 60, vatRate: 5, minQty: 21, maxQty: null },
      ],
      inventory: [{ qty: 10, reservedQty: 0 }],
    }));
    await expect(readProductSeoOffer(product.slug)).resolves.toEqual({ price: 84, currency: "AED", inStock: true });
  });

  it("distinguishes recorded zero stock from unknown inventory", async () => {
    mocks.findFirst.mockResolvedValue(offerSource({ inventory: [{ qty: 2, reservedQty: 2 }] }));
    await expect(readProductSeoOffer(product.slug)).resolves.toMatchObject({ inStock: false });
    mocks.findFirst.mockResolvedValue(offerSource({ inventory: [] }));
    await expect(readProductSeoOffer(product.slug)).resolves.toBeNull();
  });

  it.each([
    { prices: [] },
    { variants: [{ id: "active-variant" }] },
    { prices: [{ price: 1, vatRate: 5, minQty: 3, maxQty: null }] },
    { prices: [{ price: 1, vatRate: 5, minQty: 1, maxQty: 1 }] },
    { prices: [{ price: 0, vatRate: 5, minQty: 1, maxQty: null }] },
    { prices: [{ price: -1, vatRate: 5, minQty: 1, maxQty: null }] },
    { prices: [{ price: "invalid", vatRate: 5, minQty: 1, maxQty: null }] },
    { prices: [{ price: Infinity, vatRate: 5, minQty: 1, maxQty: null }] },
    { prices: [{ price: 1, vatRate: -1, minQty: 1, maxQty: null }] },
    { prices: [{ price: 1, vatRate: NaN, minQty: 1, maxQty: null }] },
    { prices: [{ price: 1, vatRate: 5, minQty: 0, maxQty: null }] },
    { moq: 0 },
    { inventory: [{ qty: NaN, reservedQty: 0 }] },
    { inventory: [{ qty: 10, reservedQty: -1 }] },
  ])("suppresses unsupported or invalid offers: %j", async (overrides) => {
    mocks.findFirst.mockResolvedValue(offerSource(overrides));
    await expect(readProductSeoOffer(product.slug)).resolves.toBeNull();
  });

  it("does not publish an AED offer when the default storefront currency differs", async () => {
    vi.stubEnv("NEXT_PUBLIC_DEFAULT_CURRENCY", "SAR");
    mocks.findFirst.mockResolvedValue(offerSource());
    await expect(readProductSeoOffer(product.slug)).resolves.toBeNull();
  });

  it("fails closed when the offer read fails", async () => {
    mocks.findFirst.mockRejectedValue(new Error("unavailable"));
    await expect(readProductSeoOffer(product.slug)).resolves.toBeNull();
  });
});

describe("productStructuredData", () => {
  it("requires a public product, trusted image and real offer", () => {
    const options = { locale: "en" as const, origin: "https://shop.example", describe: describeFallback };
    expect(productStructuredData(product, options)).toBeNull();
    expect(productStructuredData({
      ...product,
      images: [{ url: "https://placehold.co/600x600", altEn: "Placeholder", altAr: null }],
      seoOffer: { price: 10, currency: "AED", inStock: true },
    }, options)).toBeNull();
    expect(productStructuredData({ ...product, isPubliclyDiscoverable: false }, options)).toBeNull();
  });
});

describe("isUnservable", () => {
  it("is the API's 404: no row, or a row that is not ACTIVE", () => {
    expect(isUnservable({ kind: "missing" })).toBe(true);
    expect(isUnservable({ kind: "found", product: { ...product, status: "SUSPENDED" } })).toBe(true);
    expect(isUnservable({ kind: "found", product: { ...product, status: "DRAFT" } })).toBe(true);
  });

  it("does not 404 a business-only listing, which ?b2b=true serves to company members", () => {
    expect(isUnservable({ kind: "found", product: { ...product, isPubliclyDiscoverable: false } })).toBe(false);
  });

  it("does not 404 a product it could not read", () => {
    expect(isUnservable({ kind: "unknown" })).toBe(false);
  });
});

describe("productMetadata", () => {
  it("titles the document with the product and states its canonical, card and description", () => {
    const meta = build();
    expect(meta.title).toBe("Wire & Cable Lubricants");
    expect(meta.description).toBe("A clear, low-friction gel for pulling cable through conduit.");
    expect(meta.alternates).toEqual({ canonical: "https://shop.example/products/pilot-3m-itm-004049-aabf56f5" });
    expect(meta.openGraph).toMatchObject({
      type: "website",
      siteName: "Platform",
      title: "Wire & Cable Lubricants",
      url: "https://shop.example/products/pilot-3m-itm-004049-aabf56f5",
      images: [{ url: "https://images.test/wcl.png", alt: "Gel tub" }],
    });
    expect(meta.twitter).toMatchObject({ title: "Wire & Cable Lubricants", images: ["https://images.test/wcl.png"] });
  });

  it("names no canonical and no share URL when this deployment's origin is unknown", () => {
    // With no metadataBase, Next 14.2 publishes a relative canonical as a bare
    // path. A canonical is meant to be an absolute address, so when the origin
    // is unknown the page names none rather than a path with no host.
    mocks.selfOrigin.mockReturnValueOnce(null);
    const meta = build();
    expect(meta.alternates).toBeUndefined();
    expect(meta.openGraph).not.toHaveProperty("url");
  });

  it("gives a gated listing a noindex head that does not name it", () => {
    const meta = build({ isPubliclyDiscoverable: false });
    expect(meta).toEqual({ robots: { index: false, follow: false } });
    expect(JSON.stringify(meta)).not.toContain("Lubricants");
  });

  it("cuts a long description at a word, never through one", () => {
    const long = `${"Industrial conduit lubricant ".repeat(8)}end`;
    const description = String(build({ descriptionEn: long }).description);
    expect(description.length).toBeLessThanOrEqual(155);
    expect(description.endsWith("…")).toBe(true);
    expect(long.startsWith(description.slice(0, -1))).toBe(true);
    expect(long.charAt(description.length - 1)).toBe(" ");
  });

  it("falls back to the message tree's sentence, never to the other language's paragraph", () => {
    expect(build({ descriptionEn: null }).description).toBe("fallback:Wire & Cable Lubricants|3M|ITM-004049");
    expect(build({ descriptionAr: null }, "ar").description).toBe("fallback:مزلقات الأسلاك والكابلات|3M|ITM-004049");
    expect(build({ brand: null, descriptionEn: "   " }).description).toBe("fallback:Wire & Cable Lubricants||ITM-004049");
  });

  it("follows the reader's language for the name and description", () => {
    const meta = build({}, "ar");
    expect(meta.title).toBe("مزلقات الأسلاك والكابلات");
    expect(meta.description).toBe(product.descriptionAr);
  });

  it("keeps the site's card when the product has no photograph, because a child openGraph replaces the parent's", () => {
    const meta = build({ images: [] });
    expect(meta.openGraph).toMatchObject({ images: [{ url: SITE_SHARE_CARD, alt: "Platform" }] });
    expect(meta.twitter).toMatchObject({ images: [SITE_SHARE_CARD] });
  });

  it("falls back to the site card when a manufacturer image belongs to another brand", () => {
    const meta = build({
      images: [{
        url: "https://www.mennekes.org/fileadmin/products_media/produktbilder/13501.png",
        altEn: "Incorrect imported image",
        altAr: null,
      }],
    });
    expect(meta.openGraph).toMatchObject({ images: [{ url: SITE_SHARE_CARD, alt: "Platform" }] });
    expect(meta.twitter).toMatchObject({ images: [SITE_SHARE_CARD] });
  });

  it("asserts no price, offer, stock or rating", () => {
    const serialized = JSON.stringify(build()).toLowerCase();
    for (const claim of ["price", "offer", "rating", "stock", "sar", "aed"]) expect(serialized).not.toContain(claim);
  });
});
