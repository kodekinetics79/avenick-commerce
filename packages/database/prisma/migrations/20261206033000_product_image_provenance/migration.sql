-- Keep image provenance with the catalogue row it supports. The storefront must
-- be able to decide whether a photograph is an exact, reviewed manufacturer
-- match without carrying a SKU table in application code.
ALTER TABLE "ProductImage"
  ADD COLUMN "manufacturerPartNumber" TEXT,
  ADD COLUMN "sourcePage" TEXT;

CREATE INDEX "ProductImage_manufacturerPartNumber_idx"
  ON "ProductImage"("manufacturerPartNumber");

-- Backfill only exact, auditable matches: the image filename and the product's
-- persisted manufacturer part number must agree. Missing rows are skipped; the
-- catalogue does not create products or media from this migration.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "ProductImage" image
    JOIN "Product" product ON product.id = image."productId"
    JOIN "ProductCommercialMetadata" metadata
      ON metadata."productId" = product.id
    WHERE image.url LIKE '/catalog/mennekes/%.webp'
      AND metadata."manufacturerPartNumber" IS NOT NULL
      AND upper(split_part(split_part(image.url, '/', 5), '.', 1))
        <> upper(metadata."manufacturerPartNumber")
  ) THEN
    RAISE EXCEPTION 'Reviewed MENNEKES image migration found a product/MPN disagreement';
  END IF;
END $$;

UPDATE "ProductImage" image
SET
  "manufacturerPartNumber" = metadata."manufacturerPartNumber",
  "sourcePage" = 'https://www.mennekes.org/industry/product-details/'
    || metadata."manufacturerPartNumber" || '/'
FROM "Product" product
JOIN "ProductCommercialMetadata" metadata ON metadata."productId" = product.id
WHERE product.id = image."productId"
  AND image.url = '/catalog/mennekes/' || metadata."manufacturerPartNumber" || '.webp'
  AND upper(image.url) = upper('/catalog/mennekes/' || metadata."manufacturerPartNumber" || '.webp');

UPDATE "ProductImage"
SET "isPrimary" = true
WHERE id IN (
  SELECT DISTINCT ON (image."productId") image.id
  FROM "ProductImage" image
  WHERE image."manufacturerPartNumber" IS NOT NULL
  ORDER BY image."productId", image."sortOrder", image.id
);
