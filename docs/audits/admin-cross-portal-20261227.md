# Task 2 and platform ADMIN cross-portal remediation

Worktree: `/Users/zackkhan/manzil/.worktrees/seller-module-audit-20261226`  
Branch/base: `audit/ecommerce-e2e-20261227` / `ea9c4bb3`  
No commits or pushes. Other implementers have concurrent changes in this worktree; this report attributes only this task's changes.

## Persisted session revocation (Task 2)

The new pure `requireDurableSessionGate` checks the durable account, optional allowed roles, and the existing `authAt`/`sessionsValidAfter` comparison. It imports no Prisma code. Null cutoff retains undated legacy sessions; a cutoff rejects missing or older issuance. Existing role, organization, and capability checks remain in place. Session maxAge is unchanged.

| Fixed gate | File:line evidence |
|---|---|
| Shared pure gate and public export | `packages/auth/src/durable-session-gate.ts:18`, `packages/auth/src/index.ts:11`; package subpath in `packages/auth/package.json` |
| Seller API/server context, owner and staff | `apps/seller/src/lib/seller-server.ts:25` |
| Seller page/action session and pending-account context, owner and staff | `apps/seller/src/lib/auth.ts:52`, `apps/seller/src/lib/auth.ts:128` |
| Current platform administrator | `apps/admin/src/lib/auth.ts:21` |
| Legacy customer order POST, GET list, GET detail, including personal scope | `apps/customer/src/lib/durable-session.ts:5`, `apps/customer/src/app/api/orders/route.ts:120`, `apps/customer/src/app/api/orders/route.ts:240`, `apps/customer/src/app/api/orders/[id]/route.ts:12` |
| Customer support creation and read cutoff | `apps/customer/src/app/api/support/route.ts:45`, `apps/customer/src/app/api/support/route.ts:119` |
| Customer review eligibility | `apps/customer/src/app/api/products/[slug]/reviews/eligibility/route.ts:66` |
| Company completion page and action | `apps/customer/src/app/b2b/company/complete/page.tsx:33`, `apps/customer/src/app/b2b/company/complete/actions.ts:83` |
| Existing-account company registration action, including transaction reread; member status page | `apps/customer/src/app/b2b/register/page.tsx:302`, `apps/customer/src/app/b2b/register/page.tsx:377`, `apps/customer/src/app/b2b/register/page.tsx:514` |

Support GET and company registration status display add only the cutoff check: they retain the existing visibility for inactive accounts. Personal order scope helpers are unchanged.

Added tests:

- `packages/auth/src/__tests__/durable-session-gate.test.ts`
- `apps/seller/src/lib/__tests__/durable-session-gate.test.ts`
- `apps/admin/src/lib/__tests__/durable-session-gate.test.ts`
- `apps/customer/src/app/api/orders/__tests__/session-revocation.test.ts`
- `apps/customer/src/app/api/support/session-revocation.test.ts`
- `apps/customer/src/app/b2b/company/complete/page.session-revocation.test.ts`
- `apps/customer/src/app/b2b/register/page.session-revocation.test.ts`

Extended tests: legacy `order-scope.security.test.ts`, review eligibility `route.test.ts`, and company completion `actions.security.test.ts`. Tests use mocked durable rows and real revocation predicates, without a database. They cover revoked, missing issuance, fresh issuance, null cutoff, and relevant role/organization constraints.

Task 2 verification completed before the expanded audit: auth 236 tests, seller 159, admin 18, customer 454 (867 total across the selected runs). The expanded admin suite is reported separately below. Final targeted reruns also passed: seller `src/lib/__tests__` 130 tests (14 PostgreSQL tests skipped), customer touched directories 49 tests (13 PostgreSQL support tests skipped), and the complete auth suite 238 tests.

## Confirmed cross-portal fixes

| Defect and resulting behavior | File:line evidence | Focused proof |
|---|---|---|
| Company/entity audit filters were ignored by the reader; seller/actor scope did not reach it from the API. Exact scopes now reach row and count queries; tied timestamps have a deterministic ID ordering. Audit navigation/search retain the scope. | `packages/database/src/services/audit.ts:55`, `packages/database/src/services/audit.ts:77`; `apps/admin/src/app/api/admin/audit/route.ts:7`; `apps/admin/src/app/audit/page.tsx:36` | `audit-consumption.test.ts` reproduced ignored filters and unstable ordering before the fix; audit API `route.test.ts` verifies forwarding. |
| Company suspension and PO approval invalidation audits lacked companyId, so company-scoped consumption lost those events. New events now carry that scope. | `packages/database/src/services/admin.ts:545`, `packages/database/src/services/admin.ts:553` | `admin-quote-audit.pg.integration.test.ts` suspends a company, verifies PO reapproval and both scoped events, and excludes another company. |
| Admin quotes queried only legacy RFQ parent pricing. Multi-supplier quote revisions were invisible or represented by stale parent values. The register now combines nondraft supplier revisions with legacy requests without double-counting; it preserves currencies, filters/search, stable pagination, and source PO audit links. | `packages/database/src/services/admin-quotes.ts:9`, `packages/database/src/services/admin-quotes.ts:27`; export in `packages/database/src/index.ts`; `apps/admin/src/app/quotes/page.tsx:83` | Seven PostgreSQL cases in `admin-quote-audit.pg.integration.test.ts`, including two competing suppliers, accepted quote/PO provenance, legacy rows, search/status filtering, combined pagination, and keeping a historical quote visible while a replacement is still a private draft. |
| RFQ oversight called invited multi-supplier requests unassigned/not quoted. It now shows supplier invitations and response counts linking to the quote register. | `packages/database/src/services/workflow.ts:41`; `apps/admin/src/app/rfqs/page.tsx:197`, `apps/admin/src/app/rfqs/page.tsx:214` | PostgreSQL test verifies both invitations and responses are returned. |
| Support actions returned feedback in the URL, but the detail page ignored it; customer conversations were labeled “Reply to seller”. It now displays validation/recorded feedback and addresses the requester. | `apps/admin/src/app/support/[id]/page.tsx:41`, `apps/admin/src/app/support/[id]/page.tsx:102`, `apps/admin/src/app/support/[id]/page.tsx:169` | Two page-render tests in `apps/admin/src/app/support/[id]/page.test.ts`. Existing transactional reply tests also pass. |
| Expected payout business refusals fell through to an error page. They now return to settlements with feedback; unexpected errors still propagate and authority remains checked before the catch. Impossible ISO calendar dates are rejected instead of rolling into the next month. | `apps/admin/src/app/settlements/actions.ts:25`, `apps/admin/src/app/settlements/actions.ts:65`, `apps/admin/src/app/settlements/actions.ts:95`; `apps/admin/src/app/settlements/page.tsx:158` | Five `settlements/actions.test.ts` cases: missing reference, stale decision, unexpected DB error, success/actor identity, impossible date. |
| Navigation/availability metadata described live quote oversight as static and listing moderation as buyer decision approval. Labels now match the implemented workflow. | `apps/admin/src/components/layout/admin-layout.tsx`; `apps/admin/messages/en.json`, `apps/admin/messages/ar.json`; `ops/release/frontend-availability.json` | Admin translation-key suite and frontend destination/availability contract checker. Buyer award/PO authority is unchanged. |

The local browser regression is `packages/e2e/playwright/authenticated/admin-cross-portal.spec.ts`. `packages/e2e/playwright/lib/login.ts` adds an optional navigation timeout for cold local builds and waits for DOM readiness; the existing default timeout and authentication lifetime are unchanged.

Additional test files: `packages/database/src/__tests__/audit-consumption.test.ts`, `packages/database/src/__tests__/admin-quote-audit.pg.integration.test.ts`, `apps/admin/src/app/api/admin/audit/route.test.ts`, `apps/admin/src/app/settlements/actions.test.ts`, `apps/admin/src/app/support/[id]/page.test.ts`.

## Coverage and validation

All PostgreSQL mutations used the disposable local database `avenick_admin_crossportal_20261227` on loopback, initialized by `prisma migrate deploy`. No production data was changed. Tests mocked outbound email. Seller documents and bank details were synthetic fixtures; no external upload or transfer was performed.

| Path | Evidence |
|---|---|
| Seller approval, document review, owner setup invitations, stale administrator authority | 39 passing PostgreSQL tests across admin actor revocation, decision CAS, payout/refund concurrency, seller support and seller creation suites. |
| Admin company creation and shared support conversation | Six passing application PostgreSQL tests. |
| Company registration/join permission boundary | Nine passing join lifecycle PostgreSQL tests; company-admin decisions, cross-company and stale-authority refusals. Existing registration/completion tests also included in Task 2. |
| Customer support consumption | 13 PostgreSQL tests passed, including customer order tickets and seller responses without seller membership, requester scoping and staff revocation. |
| Seller notification consumption | Nine passing PostgreSQL tests for recipient/org scope, RFQ grant visibility and revoked authority. |
| Audit + RFQ/quote/PO consumption | Ten passing tests across audit consumption and new PostgreSQL quote/audit suite. |
| Admin cross-file unit regression | 20 source files / 94 tests passed; three PostgreSQL files / eight tests skipped in the no-DB unit run. Those applicable to this task ran separately with PostgreSQL. |
| Frontend contract parity | Pass: 46 admin pages, 156 checked destinations, 40 registered navigation screens; customer and seller checks also passed. |
| Admin TypeScript | `pnpm --filter @avenick/admin typecheck` passed. Seller typecheck passed in Task 2. |
| Auth TypeScript limitation | Requested `pnpm --filter @avenick/auth typecheck` fails because the package has no typecheck script. Direct package tsc also encounters its existing unresolved `@avenick/config/typescript` base. An isolated strict compilation of the new pure gate and revocation helper passed. |
| Customer TypeScript | The final customer typecheck passed after concurrent owners updated their RFQ/checkout work. Earlier checks encountered errors in those files; this task did not modify them. |

A later broad admin run collected another implementer’s temporary `apps/admin/smoke.test.cjs` and failed because it contains no Vitest tests; all 91 source tests in that run passed. The explicit `vitest run src` rerun passed all 94 source tests, including three concurrently added shipping-zone tests, and excludes that unrelated browser script. The final local browser journey passed (one test, 1.2 minutes), with zero browser console errors, uncaught page errors or HTTP 5xx responses; detailed evidence is recorded below.

The real-browser journey uses an ordinary ADMIN account, a seller owner and a company buyer. It proves seller approval unlocks the seller dashboard; payout processing/payment persists and appears in the seller portal; seller support creation and admin replies share the same conversation; company suspension invalidates an approved PO and denies the buyer company context; scoped audit access excludes seller/customer sessions; persisted administrator revocation denies both API and page access. Nine admin pages were checked at 375, 768 and 1440 pixels, with additional Arabic RTL checks for quotes/audit: 29 screenshots, no document overflow. Horizontal scrolling inside dense ledgers is intentional. Representative mobile, desktop and RTL screenshots were inspected manually.

Browser artifacts: `/tmp/avenick-admin-crossportal-playwright-output`; command log: `/tmp/avenick-admin-crossportal-browser.log`. The runtime uses isolated source mirrors and build directories under `/tmp/avenick-task2-crossportal-browser`, backed by the same disposable PostgreSQL database. An earlier dev-server run exhausted its default 4 GB heap while compiling Approvals. Restarting only this local runtime with an 8 GB heap completed the journey; no application deployment setting changed. A screenshot-only hydration warning was traced to Playwright hiding input carets before hydration; the harness now waits for hydration and preserves caret styles, and asserts that browser console errors, uncaught page errors and HTTP 5xx responses are absent.

Commands run (from the worktree root; PostgreSQL runs prefixed with the disposable `DATABASE_URL`):

```sh
pnpm --filter @avenick/auth typecheck
pnpm --filter @avenick/auth exec vitest run
pnpm --filter @avenick/admin typecheck
pnpm --filter @avenick/seller typecheck
pnpm --filter @avenick/customer typecheck
pnpm --filter @avenick/admin exec vitest run
pnpm --filter @avenick/admin exec vitest run src --maxWorkers=2 --minWorkers=1
pnpm --filter @avenick/database exec vitest run src/__tests__/audit-consumption.test.ts src/__tests__/admin-quote-audit.pg.integration.test.ts
pnpm --filter @avenick/database exec vitest run src/__tests__/admin-actor-revocation.pg.integration.test.ts src/__tests__/admin-decision-cas.pg.integration.test.ts src/__tests__/finance-refund-settlement-concurrency.pg.integration.test.ts src/__tests__/seller-support-task5.pg.integration.test.ts src/__tests__/admin-seller-creation.pg.integration.test.ts
pnpm --filter @avenick/admin exec vitest run src/app/support/actions.pg.integration.test.ts src/app/companies/__tests__/create-company.integration.test.ts
pnpm --filter @avenick/customer exec vitest run src/app/b2b/team/__tests__/join-request-lifecycle.security.integration.test.ts
pnpm --filter @avenick/seller exec vitest run src/lib/__tests__ --maxWorkers=2 --minWorkers=1
pnpm --filter @avenick/customer exec vitest run src/app/api/orders src/app/api/support src/app/api/products/\[slug\]/reviews/eligibility src/app/b2b/company/complete src/app/b2b/register --maxWorkers=2 --minWorkers=1
pnpm --filter @avenick/seller exec vitest run src/app/api/notifications/__tests__/organization-scope.pg.integration.test.ts
pnpm --filter @avenick/auth exec tsc --noEmit --strict --target ES2022 --moduleResolution bundler --module ESNext --skipLibCheck src/durable-session-gate.ts src/session-revocation.ts
pnpm --filter @avenick/customer exec vitest run src/app/api/support/route.pg.integration.test.ts --maxWorkers=1 --minWorkers=1
node scripts/verify-frontend-contracts.mjs
E2E_ALLOW_CERTIFICATION_WRITES=1 E2E_PERSONA_SET=seed E2E_SEED_PASSWORD='<local fixture password>' E2E_ADMIN_URL=http://localhost:14102 E2E_SELLER_URL=http://localhost:14101 E2E_CUSTOMER_URL=http://localhost:14100 DATABASE_URL=postgresql://zackkhan@127.0.0.1:5432/avenick_admin_crossportal_20261227 pnpm --filter @avenick/e2e exec playwright test playwright/authenticated/admin-cross-portal.spec.ts --project=authenticated --no-deps --workers=1 --reporter=list --output=/tmp/avenick-admin-crossportal-playwright-output
git diff --check
```

## Intentionally unchanged and limits

- `packages/auth/src/api.ts` already enforces cutoff for guarded API/bearer surfaces. No duplicate checks were inserted into `/api/v1` routes.
- `apps/customer/src/app/quotes/personal-rfq.ts` and the company B2B context already implement revocation; their decision scopes remain intact.
- No edits by this task to database schema, `services/rfq.ts`, `services/b2b-purchase-orders.ts`, `services/secure-checkout.ts`, `createOrder`, or `apps/customer/src/components/checkout`. Concurrent edits to these files are other implementers' work. Session-aware checks remain at HTTP/action boundaries.
- Admin quote/RFQ oversight remains read-only. Company buyer roles retain award and PO approval authority. Platform company suspension still invalidates approvals through the existing governed transaction.
- Historical audit rows with null companyId were not rewritten; the fix scopes newly emitted events.
- Company registration wiring is retained: `apps/admin/src/app/companies/company-create-form.tsx:46` invokes `createCompanyAction`; `apps/admin/src/app/companies/actions.ts:151` builds an account-setup or completion link against the customer portal. The two PostgreSQL creation tests cover new and existing owners. Company join decisions remain with company administrators (`apps/customer/src/app/b2b/team/actions.ts:220`), verified by nine PostgreSQL cases.
- RFQ invitations already create seller-recipient notifications in the same transaction (`packages/database/src/services/rfq-invitations.ts:195`). The seller notification API rechecks recipient, current organization and RFQ access; its nine PostgreSQL cases pass. This service was inspected, not edited.
- The admin notification bell is intentionally absent because the platform has no admin notification feed endpoint. Customer support responses are consumed through the ticket API/conversation, not a nonexistent customer bell. No notification feature or new delivery channel was invented.
- Local tests establish local DB/runtime wiring, not production deployment, external mail delivery, object-storage availability, bank settlement, or comprehensive visual-regression certification.
