-- Finish the Plymouth source-taxonomy repair without overwriting merchandising
-- copy that may already have been corrected in production.
--
-- Seven source rows were stored under the numeric HS-code brand `39199000`.
-- The source workbook identifies them as Plymouth products and carries the same
-- 39199000 value in its dedicated HS Code column. Repair only that proven brand
-- mismatch; preserve the live product title.

DO $$
DECLARE
  source_rows integer;
  numeric_brand_rows integer;
  numeric_brand_id text;
  plymouth_brand_id text;
  conflicting_rows integer;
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
    RAISE EXCEPTION 'Refusing Plymouth brand repair: expected at most 7 source-identified rows, found %', source_rows;
  END IF;

  SELECT id INTO numeric_brand_id FROM "Brand" WHERE slug = 'pilot-39199000';
  SELECT id INTO plymouth_brand_id FROM "Brand" WHERE slug = 'pilot-plymouth';

  -- After 0800 has successfully repaired the rows, the numeric brand is gone.
  -- That is the expected completed state, not an error.
  IF numeric_brand_id IS NULL THEN
    RETURN;
  END IF;
  IF plymouth_brand_id IS NULL THEN
    RAISE EXCEPTION 'Refusing Plymouth brand repair: Pilot Plymouth brand is missing';
  END IF;

  SELECT count(*) INTO numeric_brand_rows
  FROM "Product"
  WHERE "sku" IN (
    'PILOT-PLYMOUTH-106-0003312',
    'PILOT-PLYMOUTH-106-0014747',
    'PILOT-PLYMOUTH-106-0014748',
    'PILOT-PLYMOUTH-106-0014749',
    'PILOT-PLYMOUTH-106-0014750',
    'PILOT-PLYMOUTH-ITM-004189',
    'PILOT-PLYMOUTH-ITM-004190'
  )
    AND "brandId" = numeric_brand_id;

  IF numeric_brand_rows > 7 THEN
    RAISE EXCEPTION 'Refusing Plymouth brand repair: expected at most 7 numeric-brand rows, found %', numeric_brand_rows;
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
    RAISE EXCEPTION 'Refusing Plymouth brand repair: % rows carry a conflicting HS code', conflicting_rows;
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
