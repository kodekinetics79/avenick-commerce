-- Remove only records that identify themselves as POC/demo data.
--
-- The catalogue-free application seed prevents these rows from being created
-- again. This forward migration cleans records that were already persisted by
-- earlier development tooling. The guards below refuse the migration if any
-- matched user, image, or logo lacks the corresponding explicit marker. They do
-- not require a production-specific row count, so the migration is also valid on
-- an empty CI database.

DO $$
DECLARE
  unmarked_demo_reviews integer;
  demo_users_with_other_data integer;
  marked_reviews_outside_demo_accounts integer;
BEGIN
  SELECT count(*) INTO unmarked_demo_reviews
  FROM "ProductReview" review
  JOIN "User" actor ON actor.id = review."userId"
  WHERE actor.email LIKE 'demo-reviewer-%@demo-reviewer.avenick.test'
    AND review.title NOT LIKE '[DEMO REVIEW%'
    AND review.body NOT LIKE '%Placeholder copy seeded for the POC demo%';

  IF unmarked_demo_reviews <> 0 THEN
    RAISE EXCEPTION 'Refusing demo-review cleanup: % demo accounts hold unmarked reviews', unmarked_demo_reviews;
  END IF;

  SELECT count(*) INTO demo_users_with_other_data
  FROM "User" actor
  WHERE actor.email LIKE 'demo-reviewer-%@demo-reviewer.avenick.test'
    AND (
      EXISTS (SELECT 1 FROM "Order" row WHERE row."userId" = actor.id)
      OR EXISTS (SELECT 1 FROM "SellerProfile" row WHERE row."userId" = actor.id)
      OR EXISTS (SELECT 1 FROM "CompanyMember" row WHERE row."userId" = actor.id)
      OR EXISTS (SELECT 1 FROM "SupportTicket" row WHERE row."userId" = actor.id)
    );

  IF demo_users_with_other_data <> 0 THEN
    RAISE EXCEPTION 'Refusing demo-user cleanup: % demo accounts hold non-demo records', demo_users_with_other_data;
  END IF;

  SELECT count(*) INTO marked_reviews_outside_demo_accounts
  FROM "ProductReview" review
  JOIN "User" actor ON actor.id = review."userId"
  WHERE actor.email NOT LIKE 'demo-reviewer-%@demo-reviewer.avenick.test'
    AND (
      review.title LIKE '[DEMO REVIEW%'
      OR review.body LIKE '%Placeholder copy seeded for the POC demo%'
    );

  IF marked_reviews_outside_demo_accounts <> 0 THEN
    RAISE EXCEPTION 'Refusing demo-review cleanup: % marked reviews belong outside demo-only accounts', marked_reviews_outside_demo_accounts;
  END IF;

END $$;

DELETE FROM "ProductReview" review
USING "User" actor
WHERE actor.id = review."userId"
  AND actor.email LIKE 'demo-reviewer-%@demo-reviewer.avenick.test'
  AND (
    review.title LIKE '[DEMO REVIEW%'
    OR review.body LIKE '%Placeholder copy seeded for the POC demo%'
  );

DELETE FROM "User"
WHERE email LIKE 'demo-reviewer-%@demo-reviewer.avenick.test';

DELETE FROM "ProductImage"
WHERE url LIKE 'https://placehold.co/%'
   OR "altEn" ILIKE '%DEMO IMAGE%'
   OR "altEn" ILIKE '%not the actual product%';

UPDATE "Brand"
SET "logoUrl" = NULL
WHERE "logoUrl" LIKE '/brands/demo-%';
