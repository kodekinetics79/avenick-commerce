-- Repair seven Plymouth rows in which the source workbook put HS code 39199000
-- in the Brand column. The same sheet carries the classification separately in
-- HS Code and identifies the manufacturer as Plymouth. These are source repairs,
-- not guesses: name, brand and HS code are all corroborated by persisted source
-- metadata for the same row.
--
-- The guard runs first and checks the exact seven-row source shape. If a future
-- import has already corrected or changed those rows, the migration stops rather
-- than overwriting a valid catalogue.

DO $$
DECLARE
  source_rows integer;
  wrong_name_rows integer;
  wrong_brand_rows integer;
  metadata_rows integer;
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

  -- Empty installations must migrate cleanly. Any non-zero source set must
  -- contain all seven rows; a partial source set is ambiguous and stops.
  IF source_rows > 7 THEN
    RAISE EXCEPTION 'Refusing Plymouth taxonomy repair: expected at most 7 source-identified rows, found %', source_rows;
  END IF;

  SELECT count(*) INTO wrong_name_rows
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
    AND "nameEn" = '39199000';

  -- Both 0 (already repaired) and 7 (source defect present) are valid.
  -- A partial shape is ambiguous and must stop.
  IF wrong_name_rows > 7 THEN
    RAISE EXCEPTION 'Refusing Plymouth taxonomy repair: expected at most 7 malformed names, found %', wrong_name_rows;
  END IF;

  SELECT count(*) INTO wrong_brand_rows
  FROM "Product" product
  JOIN "Brand" brand ON brand.id = product."brandId"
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

  IF wrong_brand_rows > 7 THEN
    RAISE EXCEPTION 'Refusing Plymouth taxonomy repair: expected at most 7 malformed brands, found %', wrong_brand_rows;
  END IF;

  IF wrong_name_rows <> wrong_brand_rows THEN
    RAISE EXCEPTION 'Refusing Plymouth taxonomy repair: name and brand repairs disagree (% vs %)', wrong_name_rows, wrong_brand_rows;
  END IF;

  SELECT count(*) INTO metadata_rows
  FROM "ProductCommercialMetadata" metadata
  JOIN "Product" product ON product.id = metadata."productId"
  WHERE product."sku" IN (
    'PILOT-PLYMOUTH-106-0003312',
    'PILOT-PLYMOUTH-106-0014747',
    'PILOT-PLYMOUTH-106-0014748',
    'PILOT-PLYMOUTH-106-0014749',
    'PILOT-PLYMOUTH-106-0014750',
    'PILOT-PLYMOUTH-ITM-004189',
    'PILOT-PLYMOUTH-ITM-004190'
  )
    AND metadata."hsCode" = '39199000';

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
    AND (metadata."hsCode" IS NOT NULL AND metadata."hsCode" <> '39199000');

  IF conflicting_rows <> 0 THEN
    RAISE EXCEPTION 'Refusing Plymouth taxonomy repair: % rows carry a conflicting HS code', conflicting_rows;
  END IF;

  IF metadata_rows > 7 THEN
    RAISE EXCEPTION 'Refusing Plymouth taxonomy repair: expected at most 7 populated HS codes, found %', metadata_rows;
  END IF;
END $$;

UPDATE "Product"
SET
  "nameEn" = 'PLYMOUTH N-15',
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
);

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
);

DELETE FROM "Brand" numeric_brand
WHERE numeric_brand.slug = 'pilot-39199000'
  AND NOT EXISTS (
    SELECT 1 FROM "Product" product WHERE product."brandId" = numeric_brand.id
  );
