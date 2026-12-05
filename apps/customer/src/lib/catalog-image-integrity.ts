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

/**
 * Exact SKU → official manufacturer media mappings reviewed against the
 * manufacturer page, part number, and core electrical specifications. This
 * table is intentionally small: an unreviewed product keeps the neutral image
 * state instead of inheriting a visually similar item.
 */
/**
 * Exact ERP SKU -> official MENNEKES part number pairs.
 *
 * These are not visual guesses. They are the rows where the owner's source
 * workbook names both the imported ERP code and the manufacturer part number,
 * and the accompanying MENNEKES asset pack contains that part-numbered PNG.
 * Keeping the compact source string reviewable prevents a 154-entry wall of
 * repeated object syntax while preserving a one-to-one, auditable mapping.
 */
const MENNEKES_SKU_TO_PART = `
ITM-002207=13501,130-0049543=13502,ITM-004105=13506,130-0005274=13510,ITM-004106=13512,130-0050187=13513,ITM-004107=13516,130-0010295=13520,130-0030418=13102,130-0030419=13106,106-0022842=13112,ITM-004108=13619,ITM-002302=13620,ITM-004109=13622,ITM-002303=13624,ITM-004110=13649,ITM-003851=13625,ITM-004111=13627,ITM-002304=13629,130-0017395=13202,130-0019269=13206,130-0017403=13212,130-0027080=13216,130-0030420=13219,110-0011915=13225,101-0048741=1340,ITM-001717=1341,106-0011169=1343,ITM-003822=1345,130-0050188=1346,130-0021312=1348,ITM-004112=1719,130-0049544=1720,ITM-004113=1724,ITM-004114=3331,ITM-003823=1851,130-0049545=420,130-0029167=1137A,130-0002843=1141A,101-0010246=1145A,ITM-003824=9104,130-0024426=9105,130-0042772=9122,130-0046394=9142,ITM-003825=9150,130-0021701=9151,ITM-003826=9172,117-0011042=9182,130-0011406=128A,130-0019270=132A,130-0011407=136A,130-0030400=139,130-0002861=143,130-0002863=1462,130-0011398=1463,130-0011399=1467,130-0011400=1473,130-0031116=1491,130-0002866=1492,130-0030410=1496,130-0011402=1500,130-0031611=1147A,130-0031615=1151A,130-0031618=1155A,130-0002855=1365,130-0029709=1366,130-0031088=1390,130-0025956=1385,130-0031089=1394,130-0029708=1395,130-0002859=1399,130-0025958=3451,130-0029710=1261A,130-0002853=1248A,101-0010247=1252A,130-0014976=1474,130-0009606=1475,130-0030409=1479,130-0011401=1485,130-0014979=1501,130-0009607=1502,130-0014978=1506,130-0011403=1551,131-0009608=2180A,130-0019133=205A,130-0011408=209A,130-0009611=3575,130-0030436=212A,130-0030437=216A,130-0030468=217A,130-0012284=218A,130-0031664=222A,130-0031667=228A,130-0031595=229A,130-0030265=230A,130-0031035=234A,130-0030263=240A,130-0031627=1264A,130-0030434=1124A,130-0030435=1128A,130-0029711=3380,130-0030408=1457,130-0029712=1461,ITM-002206=14501,130-0049539=14502,ITM-003827=14506,ITM-004115=14510,ITM-004116=14512,ITM-004117=14513,ITM-004118=14516,130-0049540=14520,130-0030421=14102,130-0030422=14106,130-0030423=14112,ITM-004119=14619,ITM-002116=14620,ITM-004120=14622,ITM-004121=14624,ITM-004122=14649,ITM-004123=14625,ITM-004124=14627,ITM-002115=14629,130-0017399=14202,130-0030424=14206,130-0017404=14212,130-0027079=14216,130-0030431=14219,130-0017405=14225,106-0051935=5601306G,ITM-003828=5601406G,ITM-004125=5601506G,ITM-004126=5603306G,ITM-003829=5603406G,ITM-004127=5603506G,106-0052335=6571,130-0016494=5956A,130-0022005=5959A,ITM-004128=5602306G,ITM-004129=5602406G,ITM-004130=5602506G,ITM-004131=5604306G,ITM-003830=5604406G,ITM-004132=5604506G,130-0012100=5911A,130-0021394=5110A,130-0028220=5113A,130-0017393=7000,ITM-003831=5691A,130-0002909=5692A,130-0007654=2175B,130-0011410=9562,130-0028211=2123A,130-0005273=2177A,ITM-000055=5704403G
`.trim();

// The supplied pack contained filenames for these part numbers but no image
// bytes. A zero-byte file is not reviewed media, and substituting a nearby
// product would be a materially false catalogue claim. Keep the source pairs
// visible for audit, but do not publish them until authoritative assets exist.
const MENNEKES_PARTS_WITHOUT_MEDIA = new Set([
  "1343",
  "1346",
  "1348",
  "1719",
  "1720",
  "1724",
  "3331",
]);

const REVIEWED_MANUFACTURER_IMAGES: Record<string, ReviewedManufacturerImage> = Object.fromEntries(
  MENNEKES_SKU_TO_PART.split(",")
    .map((pair) => {
      const [erpCode, partNumber] = pair.split("=");
      if (!erpCode || !partNumber) throw new Error(`Invalid reviewed MENNEKES image pair: ${pair}`);
      return [erpCode, partNumber] as const;
    })
    .filter(([, partNumber]) => !MENNEKES_PARTS_WITHOUT_MEDIA.has(partNumber))
    .map(([erpCode, partNumber]) => [`PILOT-MENNEKES-${erpCode}`, reviewedMennekes(partNumber)]),
);

export const REVIEWED_MANUFACTURER_IMAGE_SKUS = Object.freeze(
  Object.keys(REVIEWED_MANUFACTURER_IMAGES),
);

function reviewedMennekes(partNumber: string): ReviewedManufacturerImage {
  return {
    // Keep the reviewed catalogue photography on our own origin. The official
    // manufacturer host blocks some browser requests, which previously left
    // broken images on the commercial storefront even though the mapping was
    // correct. These WebP files are compressed from the owner's MENNEKES pack.
    url: `/catalog/mennekes/${partNumber}.webp`,
    altEn: `Mennekes product ${partNumber}`,
    altAr: `منتج مينيكيس ${partNumber}`,
    manufacturerPartNumber: partNumber,
    sourcePage: `https://www.mennekes.org/industry/product-details/${partNumber}/`,
  };
}

export function reviewedManufacturerImage(sku: string): ReviewedManufacturerImage | null {
  return REVIEWED_MANUFACTURER_IMAGES[sku.trim().toUpperCase()] ?? null;
}
