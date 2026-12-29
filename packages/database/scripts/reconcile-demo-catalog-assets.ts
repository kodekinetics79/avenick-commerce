import { Country, DocumentStatus, DocumentType } from "@prisma/client";
import { db } from "../src/index";
import { requireLocalDatabase } from "./host-gate.mjs";

const IMAGE_BY_SKU: Record<string, string> = {
  "SAFETY-HELM-ANSI-YEL": "/catalog/demo/safety-helmet.webp",
  "PPE-GLOVES-NITRILE-L": "/catalog/demo/nitrile-gloves.webp",
  "OFF-A4-PAPER-80GSM-5R": "/catalog/demo/copy-paper.webp",
  "OFF-CHAIR-ERGO-PRO": "/catalog/demo/office-chair.webp",
  "INDUS-PUMP-CENTRI-2HP": "/catalog/demo/industrial-pump.webp",
  "BUILD-CEMENT-OPC-50KG": "/catalog/demo/cement-bags.webp",
  "BUILD-REBAR-12MM-G60": "/catalog/demo/steel-rebar.webp",
  "ELEC-LED-BULB-12W-E27": "/catalog/demo/led-bulb.webp",
  "FOOD-DATES-MEDJOOL-1KG": "/catalog/demo/medjool-dates.webp",
  "SUPP-HARDHAT-RED": "/catalog/demo/safety-helmet.webp",
  "GLOVES-LATEX-M-100": "/catalog/demo/nitrile-gloves.webp",
  "ELEC-POWER-STRIP-6WAY": "/catalog/demo/power-strip.webp",
  "FOOD-COFFEE-ARABICA-1KG": "/catalog/demo/coffee-beans.webp",
  "OFF-DESK-STAND-SIT": "/catalog/demo/standing-desk.webp",
  "INDUS-PIPE-GI-2IN-6M": "/catalog/demo/gi-pipes.webp",
  "SAFETY-BOOT-STEEL-42": "/images/safety-boot.png",
  "ELEC-UPS-600VA": "/catalog/demo/ups-600va.webp",
  "FOOD-WATER-5GAL": "/catalog/demo/water-bottle.webp",
};

const DATASHEETS = [
  ["SAFETY-HELM-ANSI-YEL", "avenick-safety-helmet-datasheet.pdf", "/catalog/demo/datasheets/safety-helmet.pdf"],
  ["ELEC-UPS-600VA", "avenick-ups-600va-datasheet.pdf", "/catalog/demo/datasheets/ups-600va.pdf"],
  ["INDUS-PUMP-CENTRI-2HP", "avenick-centrifugal-pump-datasheet.pdf", "/catalog/demo/datasheets/industrial-pump.pdf"],
] as const;

async function main() {
  // Marks demo datasheets APPROVED, which a real catalogue must never receive.
  requireLocalDatabase("reconcile-demo-catalog-assets");
  let imagesReconciled = 0;
  for (const [sku, localUrl] of Object.entries(IMAGE_BY_SKU)) {
    const product = await db.product.findUnique({
      where: { sku },
      select: { id: true, images: { select: { url: true } } },
    });
    if (!product) continue;
    const hasReviewedImage = product.images.some(
      ({ url }) => url.trim().length > 0 && !url.includes("placehold.co"),
    );
    if (hasReviewedImage) continue;
    await db.$transaction([
      db.productImage.deleteMany({ where: { productId: product.id } }),
      db.productImage.create({
        data: { productId: product.id, url: localUrl, isPrimary: true, sortOrder: 0 },
      }),
    ]);
    imagesReconciled += 1;
  }

  let datasheetsReconciled = 0;
  for (const [sku, fileName, fileUrl] of DATASHEETS) {
    const product = await db.product.findUnique({
      where: { sku },
      select: { id: true, sellerId: true },
    });
    if (!product) continue;
    const existing = await db.productComplianceDocument.findFirst({
      where: { productId: product.id, type: DocumentType.DATASHEET, fileName },
      select: { id: true },
    });
    const data = {
      productId: product.id,
      sellerId: product.sellerId,
      type: DocumentType.DATASHEET,
      fileUrl,
      fileName,
      issuingBody: "Avenick catalogue team",
      countries: [] as Country[],
      status: DocumentStatus.APPROVED,
      rejectionReason: null,
      reviewedAt: new Date(),
    };
    if (existing) await db.productComplianceDocument.update({ where: { id: existing.id }, data });
    else await db.productComplianceDocument.create({ data });
    datasheetsReconciled += 1;
  }

  process.stdout.write(
    `Reconciled ${imagesReconciled} placeholder/missing image(s); verified ${datasheetsReconciled} approved demo datasheet(s).\n`,
  );
}

main()
  .catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
