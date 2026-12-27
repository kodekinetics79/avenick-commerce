# Seller module census and boundary matrix

Date: 2026-12-26

Source snapshot: branch `fix/seller-module-audit-20261226`, HEAD `25d61a48e329cba6dc619dd19167486f5c7c36fa`, including the uncommitted worktree state observed while the census was written

Scope: convention files under `apps/seller/src/app` named `page.tsx`, `actions.ts`, or `route.ts`, plus the persistence and test evidence those surfaces call.

This is a source census, not a certification. It establishes that every current Seller page, server-action module, and route-handler file has an owner and an evidence class. Counts do not establish correctness. PostgreSQL, browser, lint, frontend-contract, build, object-storage, deployment, and production behavior are not claimed here because they were not run for this task.

## Evidence classes

- `verified existing`: a focused Seller unit/security test relevant to the surface passed in the baseline run. This does not promote mocked action evidence to PostgreSQL or browser proof.
- `source-only`: the route/action and its boundary are visible in current source and typecheck, but no focused behavioral test was observed in the baseline run.
- `environment-gated`: the relevant integration/browser/storage suite exists or the path needs an external environment, but it was skipped or not run here.
- `finding`: the census found a declaration conflict or a boundary that needs targeted review. It does not mean the underlying feature is necessarily broken.

## Baseline actually run

| Command | Result |
|---|---|
| `pnpm --filter @avenick/seller test` | Exit 0. Vitest: **23 test files passed, 2 skipped; 125 tests passed, 25 skipped (150 total)**. The skips were `products/__tests__/csv-import-create.pg.integration.test.ts` (11) and `lib/__tests__/seeded-marketplace-api-journey.security.integration.test.ts` (14), both environment-gated PostgreSQL/API suites. |
| `pnpm --filter @avenick/seller typecheck` | Exit 0, no diagnostics. |

The baseline started before concurrent uncommitted Task 2/3/5/6 files appeared in this shared worktree. Those later files were not counted as passing baseline evidence. No lint, frontend-contract, build, PostgreSQL, or browser command was run.

## Route census summary

Inventory command: `find apps/seller/src/app -type f | sort`, filtered to the three Next.js conventions in scope.

| Surface kind | Files | Callable surfaces |
|---|---:|---:|
| Page routes (`page.tsx`) | 31 | 31 page routes |
| Server-action modules (`actions.ts`) | 12 | 23 exported server actions/helpers |
| Route handlers (`route.ts`) | 14 | 16 exported HTTP methods |
| **Total** | **57 files** | **70 page/action/HTTP surfaces** |

The 57 files are assigned exactly once across the nine modules below. The 14 route-handler files comprise 13 `/api/**` handlers and one private document-view handler. Dynamic routes are counted once per convention file.

## Module 1 — access, account state, registration, and onboarding

Persistence: `seller-registration.ts`, Seller/User/Membership reads through `auth.ts`, and direct `SellerDocument`, `Product`, `OrderItem`, and `AuditLog` projections.

Existing tests: `seller-account-state.security.test.ts`, `seller-ssr-capability-release.security.test.ts`, `login-surface.regression.test.ts`, `seller-hardening.security.test.ts` (neutral registration response), and `onboarding/__tests__/document-selection.test.ts`.

Environment need: a seeded PostgreSQL/browser journey is still required for owner/staff/pending/suspended/deleted landing and registration state transitions.

| File | Route or exported surface | Capability/account gate | Persistence/service | Status |
|---|---|---|---|---|
| `apps/seller/src/app/page.tsx` | `/` landing redirect | Seller session; landing is selected from current membership | `sellerLandingRoute` | source-only |
| `apps/seller/src/app/login/page.tsx` | `/login` | Public authentication entry | NextAuth credentials client | verified existing |
| `apps/seller/src/app/register/page.tsx` | `/register` | Public registration entry | Registration API below | source-only |
| `apps/seller/src/app/pending/page.tsx` | `/pending` | Durable account-state check, intentionally not the ACTIVE-only Seller session helper (`pending/page.tsx:48-65`) | `getSellerAccountState`; `db.auditLog.findFirst` | source-only |
| `apps/seller/src/app/onboarding/page.tsx` | `/onboarding` | `documents.view` or `documents.manage` (`onboarding/page.tsx:187`) | `db.sellerDocument`, `db.product`, `db.orderItem` | verified existing |
| `apps/seller/src/app/api/auth/[...nextauth]/route.ts` | `GET/POST /api/auth/[...nextauth]` | Authentication plumbing; no Seller capability | NextAuth handlers | source-only |
| `apps/seller/src/app/api/auth/register/seller/route.ts` | `POST /api/auth/register/seller` | Public, rate-limited registration; no Seller capability can exist before account creation | `registerSeller`, `hashSellerPassword` | verified existing |

## Module 2 — catalog, listing review, CSV import, inventory, and listing health

Persistence: `seller-catalog.ts`, `inventory.ts`, `listing-health.ts`, `products.ts`, and explicit Prisma transactions in `products/actions.ts`. Sensitive writes call `requireCurrentSellerActor` inside the transaction (`products/actions.ts:596,791,1395,1557,1777`); inventory re-resolves the actor and stock's seller after loading the stock inside its transaction (`inventory.ts:46-68`).

Existing tests: `product-review-policy.security.test.ts`, `csv-import-status-guard.test.ts`, `product-import-policy.security.test.ts`, `product-form.security.test.ts`, `product-image-upload-accessibility.regression.test.ts`, `product-csv-create-policy.test.ts`, and `csv-import-contract.regression.test.ts`. PostgreSQL suites `csv-import-create.pg.integration.test.ts` (11 skipped) and the catalog cases in `seeded-marketplace-api-journey.security.integration.test.ts` (skipped) remain environment-gated. Browser source exists in `catalog-to-orders.spec.ts` but was not run.

| File | Route or exported surface | Required capability | Persistence/service | Status |
|---|---|---|---|---|
| `apps/seller/src/app/products/page.tsx` | `/products` | `catalog.view` or `catalog.manage` | `db.product.findMany` | source-only |
| `apps/seller/src/app/products/new/page.tsx` | `/products/new` | `catalog.manage`; independent `pricing.manage`/`inventory.manage` controls (`new/page.tsx:84-102`) | Category/brand reads; product action | source-only |
| `apps/seller/src/app/products/[id]/edit/page.tsx` | `/products/[id]/edit` | `catalog.manage`; independent pricing/inventory controls (`edit/page.tsx:63,117-118`) | Seller-scoped Product, Category, Brand reads | source-only |
| `apps/seller/src/app/products/actions.ts` | `bulkUpdateProductStatus`, `loadStatutoryVatTable`, `createProduct`, `updateProduct`, `importProductsCsv`, `archiveProductAction`, `restoreProductAction` | `catalog.manage`, plus payload-derived `pricing.manage` and `inventory.manage`; VAT-table read is session-only | Product/price/stock/audit transactions; archive/restore and listing-health services | environment-gated |
| `apps/seller/src/app/inventory/page.tsx` | `/inventory` | `inventory.view` or `inventory.manage` | `getSellerInventory` | source-only |
| `apps/seller/src/app/inventory/actions.ts` | `adjustSellerStockAction` | `inventory.manage` (`inventory/actions.ts:22`) | `adjustInventory`; seller-scoped precheck | environment-gated |
| `apps/seller/src/app/issues/page.tsx` | `/issues` | Any of `catalog.view`, `catalog.manage`, `inventory.manage`, `documents.manage` | `db.productIssue.findMany` | source-only |

## Module 3 — orders, shipments, returns, and fulfilment

Persistence: `seller-order-projections.ts`, `seller-fulfillment.ts`, `seller-shipments.ts`, `workflow.ts`, and `customer-returns.ts`. Seller line scope is explicit in projections and writes; shipment mutations re-resolve the actor, lock order/transition keys, compare expected state, and write audit rows (`seller-shipments.ts:24-52,56-101,110-160`).

Existing tests: `orders/__tests__/actions.test.ts`, `shipments/__tests__/actions.test.ts`, and `shipments/__tests__/form-state.test.ts` passed. The seeded marketplace suite's order/tenancy cases were skipped. Browser sources `shipment-workflow.spec.ts`, `tenant-isolation.spec.ts`, `catalog-to-orders.spec.ts`, and `authenticated-journeys.spec.ts` were not run.

| File | Route or exported surface | Required capability | Persistence/service | Status |
|---|---|---|---|---|
| `apps/seller/src/app/orders/page.tsx` | `/orders` | `orders.view` or `orders.fulfill` | `getSellerOrderProjections`; `db.savedView` | source-only |
| `apps/seller/src/app/orders/[id]/page.tsx` | `/orders/[id]` | `orders.view` or `orders.fulfill`; shipment control also checks `shipments.manage` | Seller-scoped `db.order.findFirst` | source-only |
| `apps/seller/src/app/orders/actions.ts` | `bulkUpdateOrderStatus` | `orders.fulfill` (`orders/actions.ts:10`) | `advanceSellerOrderItems`; scoped Order lookup | verified existing |
| `apps/seller/src/app/api/seller/orders/route.ts` | `GET /api/seller/orders` | `orders.view` (`route.ts:39-42`) | `getSellerOrderProjections` | environment-gated |
| `apps/seller/src/app/shipments/page.tsx` | `/shipments` | Any of `shipments.view`, `shipments.manage`, `orders.fulfill`, `orders.view` | Seller-scoped Shipment projection | environment-gated |
| `apps/seller/src/app/shipments/actions.ts` | `createShipment`, `advanceShipment`, `updateShipmentDetails` | `shipments.manage`; later transitions also require `orders.fulfill` in persistence | `createSellerShipment`, `advanceSellerShipment`, `updateSellerShipmentDetails` | verified existing |
| `apps/seller/src/app/returns/page.tsx` | `/returns` | `returns.view` or `returns.manage` | Seller-scoped ReturnRequest projection | source-only |
| `apps/seller/src/app/returns/actions.ts` | `setReturnStatus` | `returns.manage` (`returns/actions.ts:27`) | `workflow.setReturnStatus` | environment-gated |

## Module 4 — RFQs, quotes, messages, and support

Persistence: `rfq.ts`, `seller-rfq-read.ts`, `messaging.ts`, and `support.ts`. `SELLER_MESSAGING_PERMISSION` is `rfqs.view` (`messaging.ts:15`); reply persistence re-resolves that permission in-transaction (`messaging.ts:208`). Support writes re-resolve `support.manage`, lock the seller, scope order/ticket references, and audit (`support.ts:50-115`).

Existing tests: `marketplace-capability-boundary.security.test.ts`, `quotes/__tests__/accepted-value.test.ts`, and `quotes/__tests__/error.test.tsx`. Browser sources `rfq-to-po.spec.ts`, `seller-quotes-smoke.spec.ts`, and the support case in `buyer-seller-readiness.spec.ts` were not run. PostgreSQL RFQ/support behavior is therefore environment-gated here.

| File | Route or exported surface | Required capability | Persistence/service | Status |
|---|---|---|---|---|
| `apps/seller/src/app/quotes/page.tsx` | `/quotes` | `rfqs.view`; open/submit control checks `quotes.submit` | Seller RFQ read APIs | verified existing |
| `apps/seller/src/app/quotes/submit/page.tsx` | `/quotes/submit` | `quotes.submit` (`submit/page.tsx:119`) | RFQ workspace API; `sellerInvitationCanSubmit` | environment-gated |
| `apps/seller/src/app/quotes/actions.ts` | `submitQuoteAction` | Delegates to the `quotes.submit`-gated API route below | `fetchSellerBackend` | environment-gated |
| `apps/seller/src/app/api/seller/rfqs/route.ts` | `GET /api/seller/rfqs` | `rfqs.view` (`route.ts:8-11`) | `listSellerRfqInvitations`, `listSellerQuoteRevisions` | environment-gated |
| `apps/seller/src/app/api/seller/rfqs/[id]/route.ts` | `GET /api/seller/rfqs/[id]` | `rfqs.view` (`route.ts:9-13`) | `getSellerRfqQuoteWorkspace` | environment-gated |
| `apps/seller/src/app/api/seller/rfqs/[id]/quotes/route.ts` | `POST /api/seller/rfqs/[id]/quotes` | `quotes.submit` (`route.ts:11-15`) | `submitSupplierQuote` | environment-gated |
| `apps/seller/src/app/messages/page.tsx` | `/messages` | `rfqs.view`; quote control additionally checks `quotes.submit` | `listSellerThreads`, RFQ invitation/read counts | source-only |
| `apps/seller/src/app/messages/[id]/page.tsx` | `/messages/[id]` | `rfqs.view`; quote control additionally checks `quotes.submit` | `getSellerThread`, invitation access, mark-read | source-only |
| `apps/seller/src/app/messages/actions.ts` | `replyToThreadAction` | `rfqs.view` via `SELLER_MESSAGING_PERMISSION` | `replyToThread` | source-only |
| `apps/seller/src/app/support/contact/page.tsx` | `/support/contact` | `support.view` | No write; links to ticket register | finding |
| `apps/seller/src/app/support/tickets/page.tsx` | `/support/tickets` | `support.view`; mutation controls check `support.manage` | `listSellerSupportTickets` | environment-gated |
| `apps/seller/src/app/support/actions.ts` | `createSupportTicketAction`, `replySupportTicketAction` | `support.manage` (`support/actions.ts:30,61`) | `createSellerSupportTicket`, `replyToSellerSupportTicket` | environment-gated |

Finding: `/support/contact` now directs the Seller to the persisted ticket conversation (`support/contact/page.tsx:23-33`), but `ops/release/frontend-availability.json:242-244` still says that screen reports Seller-to-admin messaging is not connected. The route and release declaration disagree.

## Module 5 — documents and product compliance

Persistence: `seller-documents.ts`, `product-compliance.ts`, SellerDocument/ProductComplianceDocument models, and browser upload/S3 helpers. Presigning derives the seller namespace from the authenticated context, not request payload (`api/uploads/presign/route.ts:127-140`). The document viewer scopes the row by seller and only signs a key in that seller's private namespace (`documents/[id]/view/route.ts:75-105`).

Existing tests: the baseline included three passing `products/product-documents/actions.test.ts` tests (recording, foreign-key denial, validity range), plus the upload-policy checks in `product-image-upload-accessibility.regression.test.ts`. Document-view/storage tests added concurrently after the baseline are not counted as passed here. No real S3 or browser upload was run.

| File | Route or exported surface | Required capability | Persistence/service | Status |
|---|---|---|---|---|
| `apps/seller/src/app/documents/page.tsx` | `/documents` | `documents.view` or `documents.manage`; pending-review account allowed | SellerDocument projection | finding |
| `apps/seller/src/app/documents/actions.ts` | `recordSellerDocumentAction` | `documents.manage`; pending-review account allowed (`actions.ts:67-70`) | `recordSellerDocument` | environment-gated |
| `apps/seller/src/app/documents/[id]/view/route.ts` | `GET /documents/[id]/view` | `documents.view` or `documents.manage`; pending-review account allowed | SellerDocument + short-lived S3 GET | environment-gated |
| `apps/seller/src/app/compliance/page.tsx` | `/compliance` | `documents.view` or `documents.manage` | SellerDocument projection | finding |
| `apps/seller/src/app/products/product-documents/actions.ts` | `recordProductDocumentAction` | `catalog.manage` (`actions.ts:54-65`) | `recordProductComplianceDocument` | verified existing |

Finding: `ops/release/frontend-availability.json:226-239` still declares document upload/view/renewal and onboarding delivery unavailable/read-only, while the current source contains presign, record, view, renewal UI, private-key validation, and product-compliance authoring. The implementation is not certified here, but the declaration no longer describes the source and must be reconciled after storage/PostgreSQL/browser verification.

## Module 6 — settings and payout identity

Persistence: `seller-settings.ts` with encrypted bank parsing/masking. The page only gives payout/bank access to the Seller owner (`settings/page.tsx:35-43`); persistence re-resolves the actor and owner-only bank boundary.

Existing tests: `seller-hardening.security.test.ts` includes the owner-only payout-bank page/action/transaction contract. No PostgreSQL or browser settings mutation was run.

| File | Route or exported surface | Required capability | Persistence/service | Status |
|---|---|---|---|---|
| `apps/seller/src/app/settings/page.tsx` | `/settings` | `settings.manage`; payout section owner-only | `parseSellerBankDetails`, `maskIban` | finding |
| `apps/seller/src/app/settings/actions.ts` | `updateSellerProfileAction`, `updateSellerBankAction` | `settings.manage`; bank action owner-only | `updateSellerSettings` | verified existing |

Finding: `ops/release/frontend-availability.json:246-251` declares Settings read-only and self-service changes unavailable, but the source renders profile/bank forms and exposes two update actions. That is a release-truth mismatch, not proof that the mutations work end to end.

## Module 7 — finance surfaces

Persistence: SellerPayout, SellerFinancialAdjustment, TaxInvoice, Commission, `finance.ts`, `settlements.ts`, and `zatca-invoices.ts`. Financial views preserve recorded currencies rather than summing unlike currencies (`invoices/page.tsx:23-32,100,232-234`; `quotes/accepted-value.ts` has a passing currency-grouping unit test).

Existing tests: no focused payout/invoice/commission Seller test ran in the baseline. `buyer-seller-readiness.spec.ts` covers Reports, not these three ledgers. PostgreSQL and browser finance evidence is absent here.

| File | Route or exported surface | Required capability | Persistence/service | Status |
|---|---|---|---|---|
| `apps/seller/src/app/payouts/page.tsx` | `/payouts` | `finance.view` | `db.sellerPayout`, `db.sellerFinancialAdjustment` | source-only |
| `apps/seller/src/app/invoices/page.tsx` | `/invoices` | `finance.view` | `db.taxInvoice` | source-only |
| `apps/seller/src/app/api/invoices/[id]/xml/route.ts` | `GET /api/invoices/[id]/xml` | `finance.view` | Seller-scoped `db.taxInvoice.findFirst` | source-only |
| `apps/seller/src/app/commission/page.tsx` | `/commission` | `finance.view` | `db.commission` | source-only |

## Module 8 — dashboard, analytics, performance, and reports

Persistence: `products.getSellerDashboard`, `seller-traffic.ts`, `seller-settings.computeSellerPerformanceScore`, and Seller-scoped direct read models for orders, stock, returns, invoices, payouts, commissions, reviews, and messages.

Existing tests: `seller-hardening.security.test.ts` checks the dashboard API returns an explicit safe Seller DTO. Browser source `buyer-seller-readiness.spec.ts` opens `/reports`; it was not run. No focused analytics/performance/report calculation or multi-currency PostgreSQL test ran.

| File | Route or exported surface | Required capability | Persistence/service | Status |
|---|---|---|---|---|
| `apps/seller/src/app/dashboard/page.tsx` | `/dashboard` | `dashboard.view`; CTA visibility checks catalog/quote/document capabilities | `getSellerDashboard`, performance/RFQ/document counts | source-only |
| `apps/seller/src/app/api/seller/dashboard/route.ts` | `GET /api/seller/dashboard` | `dashboard.view` (`route.ts:8-11`) | `getSellerDashboard`, actionable RFQ/document counts | verified existing |
| `apps/seller/src/app/analytics/page.tsx` | `/analytics` | `analytics.view` | `loadSellerListingTraffic`, seller OrderItem projection | source-only |
| `apps/seller/src/app/performance/page.tsx` | `/performance` | `analytics.view` | `computeSellerPerformanceScore`; scoped order/shipment/return/message/review reads | source-only |
| `apps/seller/src/app/reports/page.tsx` | `/reports` | `analytics.view` | Scoped order/stock/return/invoice/payout/commission reads | environment-gated |

## Module 9 — shared navigation, recovery, localization, and operational declarations

Persistence: health/migration/integration readiness services, Notification rows, storage presigning, and audited SavedView rows.

Existing tests: `readiness.regression.test.ts`, `message-keys.regression.test.ts`, `seller-backend-origin.regression.test.ts`, `seller-hardening.security.test.ts` (AI permission mapping), and `seller-hardening-batch2.security.test.ts` (saved-view capability and forbidden/loading recovery). Frontend contracts and browser navigation were not run.

| File | Route or exported surface | Required capability | Persistence/service | Status |
|---|---|---|---|---|
| `apps/seller/src/app/forbidden/page.tsx` | `/forbidden` recovery | Seller session, no workflow capability; intentionally non-sensitive | Auth/session only | verified existing |
| `apps/seller/src/app/api/ai/draft/route.ts` | `POST /api/ai/draft` | Payload kind maps to `catalog.manage` or `quotes.submit` (`ai-draft-policy.ts`) | AI adapter; no Seller persistence | verified existing |
| `apps/seller/src/app/api/health/route.ts` | `GET /api/health` | Public liveness endpoint | None | source-only |
| `apps/seller/src/app/api/notifications/route.ts` | `GET/POST /api/notifications` | Authenticated user scope; no Seller capability | `db.notification` by `userId` | source-only |
| `apps/seller/src/app/api/ready/route.ts` | `GET /api/ready` | Public readiness endpoint | DB health, migration state, integration readiness | verified existing |
| `apps/seller/src/app/api/uploads/presign/route.ts` | `POST /api/uploads/presign` | Purpose-derived `catalog.manage` or `documents.manage` (`route.ts:43-66,127-140`) | S3 presign/upload policy | environment-gated |
| `apps/seller/src/app/saved-views/actions.ts` | `createSavedView`, `deleteSavedView` | Entity-derived `orders.view` or `catalog.view`; re-resolved in transaction (`actions.ts:16-40`) | SavedView + AuditLog | verified existing |

## Routes/actions without an obvious fixed capability gate

These are review entries, not automatic defects:

| Surface | Current boundary | Review disposition |
|---|---|---|
| `/login`, `/register`, `POST /api/auth/register/seller`, `GET/POST /api/auth/[...nextauth]` | Public/authentication lifecycle | Expected to be capability-free; retain rate-limit, neutral registration response, and durable account-state tests. |
| `GET /api/health`, `GET /api/ready` | Public operational probes | Expected to be capability-free; responses must remain non-sensitive. |
| `/`, `/forbidden` | Seller session but no workflow capability | Expected routing/recovery behavior; covered by static security tests. |
| `/pending` | Custom durable account-state boundary, intentionally bypassing ACTIVE-only session redirect | Review with Task 2 account-state matrix. |
| `GET/POST /api/notifications` | Authenticated `userId` scope, no Seller capability | Confirm notifications are intentionally person-scoped and cannot expose another seller's organization data. |
| `loadStatutoryVatTable` in `products/actions.ts` | Seller session only; read-only jurisdiction table | Confirm session-only access is intentional. |
| `submitQuoteAction` in `quotes/actions.ts` | No local capability check; delegates to the API route that enforces `quotes.submit` | Preserve downstream gate; add a focused action/API contract if local bypass becomes possible. |
| Saved-view actions, AI draft, upload presign | Dynamic/entity/purpose-derived capabilities rather than one fixed string | Gates are visible in source; keep their mapping tests. |

## Cross-cutting boundary checks

| Boundary | Current source evidence | Census disposition |
|---|---|---|
| Seller tenancy | Read queries generally include `seller.id`; mutating services scope record IDs to Seller-owned rows. Seller identity comes from session/context, not form payload, in uploads (`presign/route.ts:127-140`), shipment, support, catalog, and document actions. | Strong source pattern; PostgreSQL cross-seller denial remains environment-gated. |
| Actor re-resolution | Catalog, inventory, shipments, messages, support, settings, documents, and saved views call `requireCurrentSellerActor` or the onboarding variant inside the write transaction. Returns implements its own locked actor lookup (`workflow.ts:125-168`). | Source present; capability revocation races need PostgreSQL execution. Returns' first-membership selection deserves targeted multi-membership review. |
| Document keys | Presign namespaces are `public/sellers/<seller>/products` or `private/sellers/<seller>/{documents,product-documents}`; record/view paths validate the authenticated seller's namespace before write/read (`documents/actions.ts:85-100`; product document action `:64-75`; view route `:75-105`). | Unit source evidence exists; real S3 remains environment-gated. |
| Currency semantics | Product pricing derives jurisdiction by recorded currency; quotes group accepted value per currency; invoices explicitly avoid cross-currency sums; reports operate on recorded rows. | Unit proof exists for quote grouping and product policy; finance/report aggregates still need PostgreSQL/browser review. |
| Idempotency/retry | Shipment creation returns the existing row only when carrier/tracking match (`seller-shipments.ts:134-140`); transitions use advisory locks and expected status; catalog/inventory use locks or compare-and-set. | Shipment source changed since prior audit; PostgreSQL concurrent replay proof not run. RFQ idempotency lives in persistence but was not executed here. |
| Stale state | Shipment edit checks expected carrier/tracking/`updatedAt` and transition checks expected status (`seller-shipments.ts:39-45,67`); product updates compare status/`updatedAt`; inventory compare-and-set checks quantity/reserved quantity. | Shipment action unit tests passed; database races remain environment-gated. |
| Audit evidence | Catalog, inventory, shipment, support, settings, document, return, and saved-view writes create AuditLog rows or call services that do. Sensitive bank values are excluded by the settings service contract. | Source present; audit atomicity/query evidence needs PostgreSQL. |
| Unavailable declarations | Current release registry marks documents unavailable and Settings read-only despite connected source; its Support contact limitation also conflicts with the page's current ticket direction. | **finding** — reconcile only after targeted module verification; do not simply promote declarations to operational. |

## Prior-audit gap delta

The 2026-12-06 audit is historical evidence, not a current verdict.

| Prior gap | Current source change | What this task can prove |
|---|---|---|
| No Shipment row creation path | `createShipment` now calls `createSellerShipment`; service creation is seller-scoped, locked, replay-aware, audited, and represented by `shipment-workflow.spec.ts` (`shipments/actions.ts:18-30`; `seller-shipments.ts:105-160`). | Action-level unit tests passed. PostgreSQL and browser were not run, so end-to-end closure is **environment-gated**, not certified fixed. |
| Shared database behind source schema; RFQ tables absent | RFQ list/detail/submit routes and persistence services are present; readiness reports migration state. | No database was inspected or migrated. The gap remains **environment-gated**. |
| Release availability metadata stale | Some declarations changed (shipments and support tickets now describe limited/operational source), but Documents, onboarding/compliance, products, and Settings still conflict with current actions/UI. | Current declaration mismatch is a **finding**. |
| Authenticated browser covered only 12 of 29 historical pages | Browser source now includes product creation/edit, order detail, shipment workflow, quote submission/history, reports, inventory roles, support conversation, and tenancy. | No browser suite was run and several current pages/mutations still lack obvious journey coverage. Coverage improved in source but remains **environment-gated**. |
| Product compliance authoring/review path absent | Seller product edit renders `ProductDocumentsPanel`, which presigns and calls `recordProductDocumentAction`; admin approve/reject routes and tests exist (`product-documents-panel.tsx:95-126`; product action `:54-110`). | Three baseline Seller action tests passed. Storage, PostgreSQL, admin review, and browser handoff were not run, so full closure is **environment-gated**. |

## Unresolved questions for later tasks

1. Should `/support/contact` and its release declaration both be classified as a limited ticket entry point, or should the route redirect directly to `/support/tickets`?
2. Which release declarations should remain `limited` after real storage/PostgreSQL/browser verification, and which should become `operational`? The current registry must not be updated from source presence alone.
3. Is a Seller staff user allowed multiple active Seller memberships? If yes, the return transition actor lookup in `workflow.ts` must be tested against a target membership other than index zero.
4. Is session-only access to `loadStatutoryVatTable` intentional, or should it require `catalog.manage`/`pricing.manage` even though it is read-only?
5. Are user-scoped notifications guaranteed to contain no cross-seller organization data, or should Seller notification reads also enforce an organization capability/context?
6. Which PostgreSQL suites are authoritative for RFQ idempotency, shipment creation/replay, support conversation scope, document supersession, finance currency truth, and audit atomicity? They should be named and run by the owning follow-up tasks.
7. Browser coverage still needs an exact current-route map for `/issues`, `/messages/[id]`, `/compliance`, `/onboarding`, `/performance`, `/commission`, return mutations, document upload/view/renewal, Settings mutations, and recovery states.
## Final audit disposition

This section supersedes the baseline wording above where the two differ. The completed candidate is branch `fix/seller-module-audit-20261226`, starting from `25d61a48e329cba6dc619dd19167486f5c7c36fa`. Findings and RED/GREEN evidence are recorded in the task reports under `.superpowers/sdd/2026-12-26-seller-module-audit/reports/`; the audit workspace is local evidence and is not part of the source commits.

### Coverage completed

- All 31 Seller pages, 12 server-action modules and 14 route-handler files were assigned to a module and audited. The later tasks closed the original source-only and environment-gated gaps with focused unit, server-render, real PostgreSQL and Chromium evidence.
- The audit fixed confirmed defects across access and registration; onboarding evidence; catalog, CSV and stock; orders, shipments and returns; RFQs, quotes, messaging and support; documents and settings; finance, analytics and performance; navigation, localization and release declarations; and customer/admin cross-portal boundaries.
- The final independent review identified two Important and two Minor findings. Both Important findings and both Minor findings were fixed and re-verified. It also identified an unchanged inventory error-redaction defect; the inventory action now returns a bounded error code instead of copying exception text into the URL.
- PostgreSQL was authoritative for persistence, transaction, lock, idempotency, aggregate and cross-tenant behavior. The final Seller run executed 397 tests with PostgreSQL and no skipped tests. The full database suite passed 715/715.
- Customer and admin cross-portal tests passed 1,295 and 74 tests respectively. Seller, database, customer, admin and E2E TypeScript checks passed. Seller, customer and admin lint passed. Frontend contracts passed with 156 Seller destinations checked. Seller, customer and admin production builds passed.
- The final Chromium suite passed seven tests covering English and Arabic top-level route censuses, keyboard and mobile behavior, RTL layout, accessibility checks, restricted-staff recovery, pending-owner document recovery and the native no-JavaScript login POST contract.

### Residual limitations

These are explicit limits of the reviewed implementation, not open findings in the completed fixes:

- Object storage configuration, object existence, immutable bytes, bucket policy, malware scanning, upload receipts and signed-link revocation were not exercised. The application validates namespaces and metadata; external storage must enforce its own controls.
- External payout transfer, carrier tracking, ZATCA clearance, notification delivery and AI provider operation were not activated or certified. Their UI remains read-only or limited where appropriate.
- Authentication, populated detail routes, seeded support/order/RFQ conversations and storage-enabled document journeys were not all exercised in a live multi-portal browser deployment. Local browser coverage used synthetic personas and an isolated local database.
- Historical records with missing organization metadata or malformed legacy evidence were not reconstructed or migrated. Current producers fail closed; stored historical data requires separate migration and review.
- Quantity comparison prevents ordinary stale retries but is not a universal exactly-once operation ledger. Existing malformed stock identities and historical refunds were not rewritten.
- This audit does not certify a production deployment, remote database state, external provider acceptance, customer data or live acceptance. Those remain release actions after review of this local candidate.
