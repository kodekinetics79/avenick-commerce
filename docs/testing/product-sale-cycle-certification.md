# Product sale-cycle certification

`packages/e2e/playwright/authenticated/product-sale-cycle.spec.ts` runs in
`product-sale-cycle-certification`, dependent on the existing real-login
`auth-setup` project. The existing `catalog-to-orders-certification` still
covers independent consumer and company orders. CI runs both with one worker.
Authenticated tracing stays off because traces contain session credentials.

## Run locally

Use a migrated disposable PostgreSQL database, seed personas whose password is
`SEED_PASSWORD`, S3Mock with the configured bucket, and production builds of all
three portals. Set all `NEXT_PUBLIC_*_PORTAL_URL` values identically during
build and runtime; otherwise conditional footer links can mismatch at hydration.
Set S3 configuration **during seller build and at runtime** so
its CSP admits the browser upload. Start the portals separately; the test does
not start or reseed services.

```sh
export DATABASE_URL=postgresql://zackkhan@127.0.0.1:5432/avenick_customer_audit_20261228
export DIRECT_URL="$DATABASE_URL"
export E2E_PERSONA_SET=seed
export E2E_SEED_PASSWORD="$SEED_PASSWORD"
export E2E_CUSTOMER_URL=http://127.0.0.1:14300
export E2E_SELLER_URL=http://127.0.0.1:14301
export E2E_ADMIN_URL=http://127.0.0.1:14302
export E2E_ALLOW_CERTIFICATION_WRITES=1
pnpm --filter @avenick/database verify:personas
pnpm --filter @avenick/e2e exec playwright test --workers=1 \
  --project=product-sale-cycle-certification
```

## Journey and assertions

1. Admin creates a UUID-stamped category. Seller uploads a real image to S3Mock, sets B2C/B2B prices and 40 stock,
   and submits the UUID-stamped listing for review.
2. Platform admin approves through the review queue. Anonymous catalogue search
   must exclude the pending listing and discover the approved listing.
3. Buyer adds the product to cart and uses BANK_TRANSFER checkout through the
   real form. PostgreSQL must contain one matching B2C item, the buyer and
   seller identities, AED 120 net + AED 6 goods VAT, an unpaid bank instruction,
   PENDING_PAYMENT history and one reserved unit. Shipping is reconciled
   separately. Review eligibility must still be `not-purchased`.
4. Admin enters bank reference, credited amount and value date in `/payments`
   and clicks Confirm. Assert PAID/CONFIRMED, one paid payment with confirming
   actor/evidence, AED 6 commission at 5%, and a seller invoice draft for
   AED 126 (AED 120 net + AED 6 VAT).
5. Seller opens this exact order and creates its shipment. Advance PENDING →
   PICKED_UP → IN_TRANSIT → OUT_FOR_DELIVERY → DELIVERED using the real forms.
   Pickup consumes the reservation: 39 stock, zero reserved, exactly one OUT
   movement linked to the order. Later transitions and reload must not consume
   stock again. Assert parent and seller item fulfillment together.
6. Buyer eligibility becomes `ok`; submit a unique five-star review through
   the rating/title/body form. Assert the exact ProductReview and CREATE audit
   row, verified provenance, `already-reviewed`, and absence of a repeat form.
7. Reload and open an anonymous product page: the review text and Verified
   badge must render publicly. Check seller delivered and admin delivered/paid
   order surfaces.

Screenshots and axe results are attached at key transitions. Console errors,
uncaught errors, HTTP 5xx, failed non-loopback requests, and serious/critical
axe violations fail the test. HTTP action responses and DB polling synchronize
writes; no arbitrary sleeps, mocked payments, or direct sale-state mutations.

## Cleanup and limits

The `finally` block removes cart items only for the stamped product and
suppresses that listing through the admin UI, then deactivates its stamped
category. An unused stamped category is deleted if product creation failed. It keeps the linked product,
media, stock history, order, payment, commission, invoice draft, review and
audit evidence. Unapproved partial listings remain nonpublic. It never deletes
an order or cascades review/audit provenance. Dispose of the database and S3Mock
bucket as a unit when this evidence is no longer needed.

Paid buyer funds do not mean a paid seller payout: commission remains unsettled
and the tax invoice remains a draft. This test does not issue a tax invoice,
execute a bank transfer, pay a seller, or contact a live carrier. All results
are local certification evidence, with no production readiness claim.

## Reproduced defects

- Duplicate reviews returned HTTP 500 in the production bundle because Prisma
  error constructor identity differed across modules. The service now checks
  the driver's error name/code; a regression test failed before this change,
  then passed alongside the real PostgreSQL review suite. Unrelated database
  errors still propagate.
- Product-detail responses allowed stale public caching, so an ordinary reload
  lost the newly persisted review. The endpoint now returns `private, no-store`
  for its mutable review/inventory/price payload. A route regression test failed
  on the old cache header and passed after the fix.
- The hydration mismatch was configuration: the server's footer knew the seller
  portal URL while the client build did not. Matching build/runtime public
  origins fixes this; no footer markup was changed.

## Execution record

Verified locally on 2026-12-28 against PostgreSQL
`avenick_customer_audit_20261228`, S3Mock on port 9000, and production-built
customer/seller/admin portals on 14300/14301/14302. Branch
`audit/customer-portal-e2e-20261228`, base HEAD `e0c58dbd`.
No commit or push was made.

With the environment above and matching build/runtime portal origins:

```sh
PLAYWRIGHT_JSON_OUTPUT_FILE=/tmp/avenick-sale-cycle-20261228/final-results.json \
E2E_ALLOW_CERTIFICATION_WRITES=1 \
pnpm --filter @avenick/e2e exec playwright test --workers=1 \
  --project=catalog-to-orders-certification \
  --project=product-sale-cycle-certification \
  --output=/tmp/avenick-sale-cycle-20261228/final-output
```

Result: **8 passed, zero skipped/flaky/failed**, 70.6 seconds (six real-login
setup tests, the retained B2C/B2B catalog test, and the full sale-cycle test).
The sale-cycle took 30.6 seconds. Its ordinary browser reload asserted
`private, no-store` and the newly stored review in the actual response, without
cache-busting or waiting for cache expiration. All 13 axe checkpoints had zero
serious/critical violations; the browser health attachment contains no faults.
Sixteen transition screenshots were retained.

Order `AVN-2026-7NWFR7298` (`cmy7nwfr7002nahnnoykultuf`) finished
DELIVERED/PAID, AED 126, with stock 39/reserved 0 and exactly one outbound
movement. It has one paid bank-transfer payment, one AED 6 unsettled commission,
one AED 126 draft invoice, one verified five-star review and one review CREATE
audit row. The duplicate request returned 409/ALREADY_REVIEWED.

Evidence is under `/tmp/avenick-sale-cycle-20261228/`:

- `final-run.log`, `final-results.json`, and `final-output/`: complete browser
  result and screenshots.
- `final-evidence/`: extracted pending/paid/delivered/final DB snapshots,
  verified review/audit, ordinary reload response, axe reports, browser health
  and stamped cleanup result.
- `final-source-before.json`, `final-source-after.json`: source hashes and all
  three production build IDs. A concurrent edit only added diagnostic phase
  labels to error messages; `source-drift-review.json` verifies removing those
  labels recovers the exact pre-run source. No actions, assertions or timing
  changed. The final TypeScript check passed.
- `review-errors-red.log`, `review-errors-green.log`, `detail-cache-red.log`,
  `detail-cache-green.log`: focused failing-then-passing regression evidence.
- `database-suite.log`: 104 files / 770 tests passed against disposable
  PostgreSQL. `customer-suite.log`: 202 files / 1,479 tests passed; 12 files /
  76 existing tests skipped (customer PostgreSQL scenarios were not enabled
  for that separate suite). Database/E2E typechecks and customer production
  build passed.

Cleanup confirmed the stamped listing SUPPRESSED, its category inactive and
cart items removed while keeping all sale/audit evidence. The six temporary
persona password hashes were restored to their immediately preceding values
and verified; `credential-restoration.json` records this without credentials.
The portals remain available. Hosted CI has been wired but was not run here.
