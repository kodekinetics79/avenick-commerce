import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import {
  REVIEWED_MANUFACTURER_IMAGE_SKUS,
  isCatalogImageTrusted,
  reviewedManufacturerImage,
  trustedCatalogImages,
} from "../catalog-image-integrity";

function decodedWebPDimensions(bytes: Buffer): { width: number; height: number } | null {
  if (
    bytes.length < 20 ||
    bytes.toString("ascii", 0, 4) !== "RIFF" ||
    bytes.toString("ascii", 8, 12) !== "WEBP" ||
    bytes.readUInt32LE(4) + 8 !== bytes.length
  ) {
    return null;
  }

  let width = 0;
  let height = 0;
  let hasImagePayload = false;
  for (let offset = 12; offset + 8 <= bytes.length; ) {
    const kind = bytes.toString("ascii", offset, offset + 4);
    const length = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + length;
    if (end > bytes.length) return null;

    if (kind === "VP8X" && length >= 10) {
      width = 1 + bytes.readUIntLE(start + 4, 3);
      height = 1 + bytes.readUIntLE(start + 7, 3);
    } else if (kind === "VP8 " && length >= 10) {
      if (bytes[start + 3] !== 0x9d || bytes[start + 4] !== 0x01 || bytes[start + 5] !== 0x2a) {
        return null;
      }
      width = bytes.readUInt16LE(start + 6) & 0x3fff;
      height = bytes.readUInt16LE(start + 8) & 0x3fff;
      hasImagePayload = true;
    } else if (kind === "VP8L" && length >= 5) {
      if (bytes[start] !== 0x2f) return null;
      const bits = bytes.readUInt32LE(start + 1);
      width = (bits & 0x3fff) + 1;
      height = ((bits >>> 14) & 0x3fff) + 1;
      hasImagePayload = true;
    }

    offset = end + (length % 2);
  }

  return hasImagePayload && width > 0 && height > 0 ? { width, height } : null;
}

describe("catalog image integrity gate", () => {
  it("quarantines Mennekes-hosted images attached to a different brand", () => {
    const url = "https://www.mennekes.org/fileadmin/products_media/produktbilder/13501.png";
    expect(isCatalogImageTrusted(url, "3M")).toBe(false);
    expect(isCatalogImageTrusted(url, "BG Nexus")).toBe(false);
    expect(isCatalogImageTrusted(url, null)).toBe(false);
  });

  it("retains manufacturer-hosted images only for the matching brand", () => {
    const url = "https://www.mennekes.org/fileadmin/products_media/produktbilder/13501.png";
    expect(isCatalogImageTrusted(url, "MENNEKES Electric GmbH")).toBe(true);
  });

  it("quarantines explicitly marked demo images even when the brand matches", () => {
    const url = "https://www.mennekes.org/fileadmin/products_media/produktbilder/13501.png";
    expect(isCatalogImageTrusted(url, "Mennekes", ["[DEMO IMAGE — not the actual product]"])).toBe(
      false,
    );
    expect(
      trustedCatalogImages(
        [
          {
            url,
            altEn: "[DEMO IMAGE — not the actual product] Mennekes",
          },
        ],
        "Mennekes",
      ),
    ).toEqual([]);
  });

  it("keeps neutral or first-party image sources and rejects empty values", () => {
    expect(isCatalogImageTrusted("/media/product.png", "3M")).toBe(true);
    expect(isCatalogImageTrusted("https://cdn.avenick.com/product.png", "3M")).toBe(true);
    expect(isCatalogImageTrusted("   ", "3M")).toBe(false);
  });

  it("rejects placeholder-service images before they reach product cards", () => {
    expect(
      isCatalogImageTrusted(
        "https://placehold.co/600x600/FF6600/fff?text=Hi-Vis+Vest",
        "Demo supplier",
      ),
    ).toBe(false);
  });

  it("filters a mixed gallery without mutating the approved records", () => {
    const approved = { url: "https://cdn.avenick.com/3m-lubricant.png", altText: "3M lubricant" };
    expect(
      trustedCatalogImages(
        [
          {
            url: "https://www.mennekes.org/fileadmin/products_media/produktbilder/13501.png",
            altText: "wrong",
          },
          approved,
        ],
        "3M",
      ),
    ).toEqual([approved]);
  });

  it("returns only exact, reviewed manufacturer mappings", () => {
    expect(reviewedManufacturerImage("PILOT-MENNEKES-ITM-004108")).toMatchObject({
      manufacturerPartNumber: "13619",
      url: "/catalog/mennekes/13619.webp",
      sourcePage: "https://www.mennekes.org/industry/product-details/13619/",
    });
    expect(reviewedManufacturerImage("PILOT-MENNEKES-ITM-004107")).toMatchObject({
      manufacturerPartNumber: "13516",
      url: "/catalog/mennekes/13516.webp",
      sourcePage: "https://www.mennekes.org/industry/product-details/13516/",
    });
    expect(reviewedManufacturerImage("PILOT-MENNEKES-ITM-000055")).toMatchObject({
      manufacturerPartNumber: "5704403G",
      url: "/catalog/mennekes/5704403G.webp",
    });
    expect(REVIEWED_MANUFACTURER_IMAGE_SKUS).toHaveLength(147);
    for (const skuWithoutMedia of [
      "PILOT-MENNEKES-106-0011169",
      "PILOT-MENNEKES-130-0050188",
      "PILOT-MENNEKES-130-0021312",
      "PILOT-MENNEKES-ITM-004112",
      "PILOT-MENNEKES-130-0049544",
      "PILOT-MENNEKES-ITM-004113",
      "PILOT-MENNEKES-ITM-004114",
    ]) {
      expect(reviewedManufacturerImage(skuWithoutMedia)).toBeNull();
    }
    expect(reviewedManufacturerImage("PILOT-3M-ITM-004049")).toBeNull();
  });

  it("ships a non-empty, structurally decodable first-party WebP for every reviewed mapping", () => {
    const publicRoot = resolve(fileURLToPath(new URL("../../../public", import.meta.url)));
    for (const sku of REVIEWED_MANUFACTURER_IMAGE_SKUS) {
      const image = reviewedManufacturerImage(sku);
      expect(image).not.toBeNull();
      expect(image?.url.startsWith("/catalog/mennekes/")).toBe(true);
      const bytes = readFileSync(resolve(publicRoot, image!.url.slice(1)));
      expect(bytes.byteLength, `${sku} must not map to an empty asset`).toBeGreaterThan(0);
      expect(decodedWebPDimensions(bytes), `${sku} must map to a valid WebP`).not.toBeNull();
    }
  });
});
