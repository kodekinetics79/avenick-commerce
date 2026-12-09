-- Repair seven Plymouth rows whose source workbook put HS code 39199000 in the
-- Brand column. Production already had useful merchandising titles, so preserve
-- the live title and repair only the proven brand linkage and HS metadata.
--
-- This migration is deliberately idempotent. It also permits the recovery shape
-- where the same change has already been made by the later 0900 migration.

DO $$
DECLARE
  source_rows integer;
  malformed_rows integer;
  conflicting_rows integer;
  numeric_brand_id text;
  plymouth_brand_id text;
BEGIN
  SELECT count(*) INTO source_rows
  FROM "Product" product
  JOIN "ProductCommercialMetadata" metadata ON metadata."productId" = product.id
  WHERE product."sku" IN (
    'PILOT-PLYMOUTH-106-0003312',
    'PILOT-PLYMOUTH-106-0014747',
    'PILOT-PLYMOUTH-106-0014748',
    'PILOT-PLYMOUTH-106-0014749',
    'PILOT-PLYMOUTH-106-0014750',
    'PILOT-PLYMOUTH-ITM-004189',
    'PILOT-PLYMOUTH-ITM-004190'
  )
    AND metadata."sourceSheet" = 'Plymouth'
    AND metadata."manufacturerPartNumber" IS NOT NULL;

  IF source_rows > 7 THEN
    RAISE EXCEPTION 'Refusing Plymouth taxonomy repair: expected at most 7 source-identified rows, found %', source_rows;
  END IF;

  SELECT id INTO numeric_brand_id FROM "Brand" WHERE slug = 'pilot-39199000';
  SELECT id INTO plymouth_brand_id FROM "Brand" WHERE slug = 'pilot-plymouth';

  IF source_rows = 0 AND numeric_brand_id IS NULL THEN
    RETURN;
  END IF;
  IF plymouth_brand_id IS NULL THEN
    RAISE EXCEPTION 'Refusing Plymouth taxonomy repair: Pilot Plymouth brand is missing';
  END IF;

  SELECT count(*) INTO malformed_rows
  FROM "Product" product
  LEFT JOIN "Brand" brand ON brand.id = product."brandId"
  WHERE product."sku" IN (
    'PILOT-PLYMOUTH-106-0003312',
    'PILOT-PLYMOUTH-106-0014747',
    'PILOT-PLYMOUTH-106-0014748',
    'PILOT-PLYMOUTH-106-0014749',
    'PILOT-PLYMOUTH-106-0014750',
    'PILOT-PLYMOUTH-ITM-004189',
    'PILOT-PLYMOUTH-ITM-004190'
  )
    AND brand."nameEn" = '39199000';

  IF malformed_rows > 7 THEN
    RAISE EXCEPTION 'Refusing Plymouth taxonomy repair: expected at most 7 malformed brands, found %', malformed_rows;
  END IF;

  SELECT count(*) INTO conflicting_rows
  FROM "Product" product
  LEFT JOIN "ProductCommercialMetadata" metadata ON metadata."productId" = product.id
  WHERE product."sku" IN (
    'PILOT-PLYMOUTH-106-0003312',
    'PILOT-PLYMOUTH-106-0014747',
    'PILOT-PLYMOUTH-106-0014748',
    'PILOT-PLYMOUTH-106-0014749',
    'PILOT-PLYMOUTH-106-0014750',
    'PILOT-PLYMOUTH-ITM-004189',
    'PILOT-PLYMOUTH-ITM-004190'
  )
    AND metadata."hsCode" IS NOT NULL
    AND metadata."hsCode" <> '39199000';

  IF conflicting_rows <> 0 THEN
    RAISE EXCEPTION 'Refusing Plymouth taxonomy repair: % rows carry a conflicting HS code', conflicting_rows;
  END IF;
END $$;

UPDATE "Product"
SET
  "brandId" = (SELECT id FROM "Brand" WHERE slug = 'pilot-plymouth'),
  "updatedAt" = now()
WHERE "sku" IN (
  'PILOT-PLYMOUTH-106-0003312',
  'PILOT-PLYMOUTH-106-0014747',
  'PILOT-PLYMOUTH-106-0014748',
  'PILOT-PLYMOUTH-106-0014749',
  'PILOT-PLYMOUTH-106-0014750',
  'PILOT-PLYMOUTH-ITM-004189',
  'PILOT-PLYMOUTH-ITM-004190'
)
  AND "brandId" = (SELECT id FROM "Brand" WHERE slug = 'pilot-39199000');

UPDATE "ProductCommercialMetadata"
SET
  "hsCode" = '39199000',
  "updatedAt" = now()
WHERE "productId" IN (
  SELECT id FROM "Product"
  WHERE "sku" IN (
    'PILOT-PLYMOUTH-106-0003312',
    'PILOT-PLYMOUTH-106-0014747',
    'PILOT-PLYMOUTH-106-0014748',
    'PILOT-PLYMOUTH-106-0014749',
    'PILOT-PLYMOUTH-106-0014750',
    'PILOT-PLYMOUTH-ITM-004189',
    'PILOT-PLYMOUTH-ITM-004190'
  )
)
  AND ("hsCode" IS NULL OR "hsCode" = '39199000');

DELETE FROM "Brand" numeric_brand
WHERE numeric_brand.slug = 'pilot-39199000'
  AND NOT EXISTS (
    SELECT 1 FROM "Product" product WHERE product."brandId" = numeric_brand.id
  );
