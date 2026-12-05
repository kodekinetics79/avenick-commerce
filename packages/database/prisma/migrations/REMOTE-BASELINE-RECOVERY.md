# Remote migration baseline recovery

## Why the normal deploy must not run yet

The connected Avenick Neon database has application tables but no
`_prisma_migrations` table. `prisma migrate status` consequently reports every
migration as pending. Running `prisma migrate deploy` in that state would replay
the initial migration into existing tables and fail partway through.

This is a one-time history recovery, not permission to reset, push, or recreate
the database. Never use `prisma migrate reset`, `prisma db push`, or edit an
applied migration to address it.

Both connection variables must point at the recovery branch. The Prisma schema
has a `directUrl`; overriding only `DATABASE_URL` leaves migration commands able
to connect to the old `DIRECT_URL` target.

## Verified legacy baseline

On 2026-12-05 the remote `public` schema was read-only compared with a disposable
PostgreSQL database built from these migrations:

- `20260530234542_init_avenick_schema`
- `20260601010030_add_requisition_lists`
- `20260601012214_add_product_reviews`
- `20260601013412_add_support_tickets`
- `20260601015750_fk_index_coverage`
- `20260601020742_add_shipments_returns`
- `20260601021629_add_perf_tracking`
- `20260601140830_add_saved_views`
- `20260703004406_add_order_idempotency_key`
- `20260730234500_enforce_catalog_display_price_uniqueness`
- `20260813014500_pilot_commerce_control_plane`
- `20260813020500_governed_purchase_order_lines`
- `20260813050000_fenced_integration_leases`
- `20260813143000_po_approval_and_order_fingerprints`
- `20260813170000_integration_runtime_integrity`
- `20260813183000_minimize_order_fingerprint`
- `20260813193000_refund_clawback_and_po_placing`
- `20260813210000_variant_refund_commercial_truth`
- `20260813213000_rfq_quote_version`
- `20260813223000_company_integration_routing`
- `20260814160000_real_catalog_discovery_search`
- `20260903200000_shipping_zones`
- `20260905120000_product_view_signal`
- `20260905180000_company_registration_evidence`
- `20260906060000_reconcile_registration_evidence`

The comparison covered relations, columns and defaults, constraints, indexes,
triggers, functions, enums and row-level-security policies. Both sides produced
1,780 normalized catalog lines and this SHA-256 fingerprint:

`20ba3c4f09ff4f2353f334814413ad3adb169392658c19b2e4a616cedb1bee4d`

`prisma migrate diff` also returned an empty migration. This fingerprint is
point-in-time evidence, not a permanent assumption: repeat the comparison on a
fresh Neon branch immediately before resolving history. Stop if it differs.

## Recovery procedure

1. Create a protected Neon branch from the current database. Keep the source
   database untouched until the complete procedure and application smoke suite
   pass on the branch.
2. Export both branch URLs. The pooled URL is for application/runtime checks;
   the direct, non-pooler URL is mandatory for migrations.

   ```bash
   export DATABASE_URL='<branch pooled URL>'
   export DIRECT_URL='<branch direct URL>'
   ```

3. Repeat the read-only schema comparison and data preflight on the branch.
   Confirm the source still has no `_prisma_migrations` table, no legacy banking
   records that cannot be encrypted, and no duplicate canonical payout transfer
   references. The committed fingerprint command is read-only:

   ```bash
   bash packages/database/scripts/schema-fingerprint.sh "$DIRECT_URL"
   ```

   It must print 1,780 lines and the verified hash above. Stop on any mismatch.
4. Mark only the 25 migrations in **Verified legacy baseline** as applied. For
   each exact name above, run:

   ```bash
   pnpm --filter @avenick/database exec prisma migrate resolve --applied '<migration name>'
   ```

5. Run status. Exactly these eleven migrations must remain pending:

   ```text
   20260905130000_mobile_identity_and_sessions
   20260905140000_user_sessions_valid_after
   20260905150000_order_vat_component_split
   20260907120000_company_join_requests
   20260930010000_complete_fk_index_coverage
   20260930011000_commerce_write_guards
   20260930012000_multi_supplier_rfq_foundation
   20261205190000_zatca_seller_scoped_invoices
   20261205210000_payout_beneficiary_hardening
   20261205220000_reconcile_tax_invoice_updated_at_default
   20261205230000_product_datasheet_document_type
   ```

6. Apply the normal deployment wrapper on the branch. It applies the eleven
   forward migrations and verifies the seller-bank encryption backfill:

   ```bash
   pnpm --filter @avenick/database db:deploy
   ```

7. Require all of the following before considering the branch proof complete:

   ```bash
   pnpm --filter @avenick/database exec prisma migrate status
   pnpm --filter @avenick/database exec prisma migrate diff \
     --from-url "$DIRECT_URL" \
     --to-schema-datamodel prisma/schema.prisma \
     --exit-code
   pnpm --filter @avenick/database test
   ```

   Status must say the schema is up to date, diff must say no difference, and
   the complete database test suite must pass. Then run authenticated seller,
   admin, customer and company-buyer smoke tests against the branch.
8. Schedule a maintenance window, take a final backup/branch, repeat the exact
   fingerprint and preflight against the source database, and only then repeat
   steps 4-7 on the source. Preserve the recovery branch until production
   acceptance is signed off.

## Disposable proof already completed

Before the datasheet type was added, the then-current 35-migration chain was
applied from an empty local database with no schema difference afterward. A
second disposable database reproducing the remote legacy baseline was resolved
with the 25 names above; `migrate deploy` then applied the ten forward
migrations present at that time and ended at 35 applied migrations with no
schema difference. No remote write was made during either proof. That evidence
is historical only: the current 36-migration chain and the protected recovery
branch must be reverified through step 7 before release.
