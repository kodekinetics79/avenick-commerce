# Seller, storefront, and admin re-audit

Date: 2026-12-06
Source reviewed: `de550a100b82e8eb4d1c562a7ec8144cf035155a`
Scope: seller capabilities, their storefront/admin wiring, database boundary, production entry points, and verification coverage. This was a read-only audit; no live seller or admin data was mutated.

## Verdict

**Not certified clean.** Core commerce wiring is substantial and several critical controls are sound, but five material gaps remain before the seller portal can be certified end to end:

1. Shipment creation is missing. The shipment register and transition action exist, but no code path creates a `Shipment` row. Admin explicitly states this capability gap; seller shipment actions cannot operate on records that are never created.
2. The configured shared database is behind the source schema. `prisma migrate status` lists all 34 migrations as unapplied and `_prisma_migrations` is absent. `RFQSupplierInvitation` and `RFQQuote` tables are absent, while current seller quote/history code queries them. Deployed health reports migrations ready, so this is proven for the configured shared development database, not yet proved against production.
3. Release capability metadata is stale. The manifest says tiered prices, document upload/renewal, settings edits, seller inventory creation, and quote history are unavailable when source contains wired implementations. Certification cannot rely on this file until it describes the current product.
4. Authenticated browser coverage is incomplete. The seller journey visits 12 of 29 pages. Untested routes include product creation/edit, quote submission, messages and replies, listing issues, compliance, onboarding, support, performance, commission, order detail, and most mutations.
5. Product-level `ProductComplianceDocument` review exists in admin/service code, but no seller creation path or admin review screen was found. This is a dormant model with no end-to-end capability.

## Capability wiring

| Capability | Seller | Storefront | Admin | Assessment |
|---|---|---|---|---|
| Registration, review, approval/rejection | `/register`, `/pending` | Seller registration entry | `/sellers/pending`, `/sellers/[id]` | Wired; rejection reason reaches seller. |
| Catalog create/edit/archive | Product wizard, price tiers, stock, archive/restore | Public gate requires active seller, active public listing, channel flags | Approval queue and suppression/restore | Wired; automated journey misses create/edit/archive. |
| Inventory | Seller stock read from `InventoryStock` | Availability derives from quantity minus reservation | Warehouse stock adjustment and audits | Wired; seller page is read-only while the product form owns initial stock. |
| Listing health/issues | `/issues` | Listing omitted unless discoverable; detail applies seller/status gate | Product issues feed moderation | Wired; no dedicated browser certificate. |
| Orders/fulfilment | Seller advances only its own lines | Buyer order detail derives from aggregate order status | Admin can advance/cancel/note | Wired with transaction fences and history. |
| Shipments | Register plus forward transitions | Buyer sees order status | Shipment/pick-pack registers | **Incomplete:** no row creation path. |
| Returns/refunds | Seller can advance state machine | Customer creates company/personal returns | Admin can approve/reject/refund | Wired; requires disposable DB certification. |
| RFQ/quotes/messages | Invitation inbox, quote revisions, thread replies | Company creates invited RFQs; buyer awards immutable quote | RFQ register is read-only | Wired in schema/source; unavailable in shared DB due to drift. |
| Documents/compliance | Upload to private storage, renewal, admin decisions | No seller-document exposure expected | Compliance and seller review | Wired when S3 is configured; current `.env.local` has MinIO variables, while upload code expects `S3_*`. |
| Payouts/invoices/commission | Seller read models | Orders expose invoice linkage where applicable | Settlements generate/advance payouts; finance ledger | Wired; no external payout rail or PDF delivery. |
| Settings | Profile and encrypted bank-account updates | Seller identity shown on product detail only with evidence gates | Seller detail shows profile | Wired and audited; bank values are not copied into audit. |
| Support | Existing seller tickets only | Customer can create a support ticket | Admin ticket transition register | Seller-to-admin ticket creation is intentionally unavailable; shared ticket table exists. |
| Analytics/performance | Seller-scoped traffic and score | View signals feed seller traffic | Admin performance views | Wired; no export. |

## Security and tenancy

The shared-schema model is defensible only while every service explicitly scopes by seller or company. Current source repeatedly re-resolves the actor inside the write transaction, fences stock and order rows, scopes document/file access, encrypts bank fields, and refuses unauthenticated production APIs with 401. Those are strengths.

Current hardening priorities:

- Add a machine-checked authorization matrix for owner, seller staff, buyer, company roles, admin, and workers. A route-level permission test is not sufficient for mutations.
- Keep RLS out until there is a complete transaction-local context design; do not partially enable it.
- Use separate runtime, migration, backup, and analytics roles. The application should not retain schema-owner privileges at runtime.
- Verify retention and immutable audit behavior for commercial and PII evidence.
- Exercise backup restore and cross-tenant denial on a disposable database, not the shared marketplace database.

## Database architecture findings

- 84 Prisma models and 45 enums are active in one PostgreSQL database. Domain boundaries are sensible, but the schema must be treated as multiple bounded contexts sharing one physical cluster.
- Every explicit relation has a leading index contract, and composite indexes exist for common seller/company/status/created-time paths.
- Operational pagination still uses `OFFSET` in at least 15 service queries. Use deterministic cursor pagination on large tables: audit logs, notifications, views, payouts, orders, RFQs, and support.
- Prisma does not create concurrent indexes automatically. Large index changes need reviewed SQL, lock timeouts, and production-shaped testing.
- Migration drift is not merely a local setup issue: the readiness probe deliberately treats a missing migration table as `unknown` and keeps serving. That is operationally reasonable for rolling deploys, but release certification must independently compare the deployed schema and application version.
- The current schema is forward-only in production. Preserve expand/backfill/validate/contract for destructive changes.

## Verification evidence

Completed in this audit:

- Seller tests: 81 passed, 12 skipped; the 12 skipped are seeded marketplace API integration tests against a remote database.
- Admin tests: 33 passed, 4 skipped PostgreSQL integration tests.
- Database tests: 330 passed, 215 skipped; skips require a disposable/local PostgreSQL target.
- Seller, customer, and admin production builds completed successfully.
- Seller and admin TypeScript checks passed.
- Frontend navigation/availability contracts passed.
- Prisma schema validation and client generation passed.
- Production `avenick.com`, `seller.avenick.com`, and `admin.avenick.com` readiness endpoints returned ready; unauthenticated seller/admin APIs returned 401.
- Production seller deployment currently aliases `de550a10`; seller and admin login pages returned HTTP 200 and clean browser console checks.

Not completed:

- Authenticated seller/admin browser journeys against a disposable, current-schema database because this checkout has no test persona password and its configured database is unmigrated.
- Real object-storage upload/view, because the local uploader is not enabled with the expected `S3_*` configuration.
- Payout-provider transfer, invoice PDF delivery, carrier integration, support-ticket creation for sellers, and product compliance document authoring, which are outside currently implemented capabilities.
- Production mutation tests. These are intentionally prohibited without isolated data.

## Remediation order

1. Create an end-to-end shipment record at the fulfilment transition or pick-pack handoff, with idempotency and carrier/tracking ownership.
2. Migrate a disposable database to all 34 migrations; seed it; run the new RFQ/quote, shipment, document, upload, returns, finance, and cross-tenant suites.
3. Reconcile production schema state with the deployed commit, then keep the readiness probe and an explicit release schema fingerprint in the deploy gate.
4. Update `ops/release/frontend-availability.json` to match implemented capabilities and limitations.
5. Extend authenticated journeys to every seller page and to mutations on isolated data.
6. Resolve the document-storage configuration contract and the dormant product-compliance authoring/review path.
7. Add cursor pagination and measured query plans for large operational ledgers.
8. Define and test database roles, backup restore, PII retention, and a future RLS ADR.

## Release decision

Treat seller catalog, order fulfilment, returns, settings, and finance read surfaces as **locally verified**. Treat RFQ quote history and new supplier quotation as **source-verified but blocked from local certification by schema drift**. Treat shipment fulfilment as **incomplete**, and do not describe the seller portal as fully wired until shipment creation and authenticated current-schema certification are completed.
