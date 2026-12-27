# Seller Module Audit and Remediation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Audit every implemented Seller module, fix confirmed material defects with test-first evidence, and leave a reviewed candidate with explicit coverage limits.

**Architecture:** Inventory route/action/service surfaces, audit in business dependency order, and isolate each remediation in the owning Seller or database service. Sensitive mutations re-resolve actor and Seller scope inside the database transaction. Ponytail is an auxiliary complexity review of the resulting changes.

**Tech Stack:** Next.js 15, React 19, TypeScript, Vitest, Playwright, PostgreSQL, Prisma, Turborepo, pnpm.

**Spec:** `docs/superpowers/specs/2026-12-26-seller-module-audit-design.md`

## Global Constraints

- Base commit: `25d61a48e329cba6dc619dd19167486f5c7c36fa`.
- Branch: `fix/seller-module-audit-20261226`.
- PostgreSQL is authoritative for persistence and transaction correctness; action mocks do not certify it.
- Preserve existing tested behavior and unrelated worktree changes.
- Every fix follows RED → GREEN → REFACTOR and names the production change that makes its test fail first.
- A module is complete only when its route/action/service paths, existing tests, and relevant boundaries have been checked.
- No production mutation and no production certification claim from local test evidence.
- Use the current Graphify scan only to locate the selected Seller source root; verify all claims against source.

## Review Focus

- Seller staff capabilities revoked after page render but before a server action commit.
- Cross-seller record identifiers supplied through forms, URLs, or generated CSV rows.
- Multi-step state transitions interrupted by retries, stale versions, or two operators.
- Currency, tax, quantity, stock, and settlement figures shown under the wrong semantics.
- Empty, partial, failed, or unavailable cross-portal data rendered as a successful state.

---

### Task 1: Seller module census and boundary matrix

**Files:**
- Create: `docs/architecture/SELLER_MODULE_AUDIT_2026-12-26.md`
- Test: `scripts/verify-seller-module-coverage.mjs` (new if a durable machine check is needed)

**Interfaces:**
- Consumes: current route/action/API conventions under `apps/seller/src/app`.
- Produces: a matrix that names every Seller page, route, action, capability, service, and current evidence class.

- [ ] **Step 1: Generate the candidate inventory from source files**

Run: `find apps/seller/src/app -type f | sort`

Expected: all pages, actions, and route handlers are listed.

- [ ] **Step 2: Record the matrix and initial verification state**

List each module, user-visible workflow, page, mutation, capability, service, test, PostgreSQL need, and browser need. Mark unverified items explicitly.

- [ ] **Step 3: Run baseline checks**

Run: `pnpm --filter @avenick/seller test`, `pnpm --filter @avenick/seller typecheck`, `pnpm --filter @avenick/seller lint`, `pnpm test:frontend-contracts`, `pnpm --filter @avenick/seller build`.

Expected: each exits 0, or the exact failure is recorded before remediation.

- [ ] **Step 4: Commit the census**

```bash
git add docs/architecture/SELLER_MODULE_AUDIT_2026-12-26.md
git commit -m "docs: add seller module audit matrix"
```

### Task 2: Access, registration, onboarding, and account-state audit

**Files:**
- Audit: `apps/seller/src/lib/{auth,seller-access,seller-server,seller-permissions}.ts`
- Audit: `apps/seller/src/app/{login,register,pending,onboarding}/**`
- Modify and test: exact files named by confirmed findings.

**Interfaces:**
- Consumes: durable User status, SellerProfile status, SellerMembership status.
- Produces: verified landing, denial, and onboarding behavior for owner, staff, pending, suspended, and deleted accounts.

- [ ] **Step 1: Reproduce each confirmed bypass or wrong-state behavior in a focused failing test**

```ts
// Test only the confirmed expected behavior; do not write the production fix yet.
it("rejects an inactive owner session even when the JWT role is SELLER_OWNER", () => {
  expect(sellerUserCanAccess({ role: "SELLER_OWNER", status: "SUSPENDED", deletedAt: null })).toBe(false);
});
```

- [ ] **Step 2: Verify RED**

Run: `pnpm --filter @avenick/seller test -- <test-file>`

Expected: the new assertion fails for the missing behavior, not a setup error.

- [ ] **Step 3: Implement the smallest fix in the owning access or onboarding module**

Apply the same durable-state check at the page/action boundary and in the transaction that writes Seller state.

- [ ] **Step 4: Verify GREEN and the module suite**

Run: `pnpm --filter @avenick/seller test -- <test-file>` then `pnpm --filter @avenick/seller test`.

Expected: focused and full Seller unit suites pass.

- [ ] **Step 5: Commit the module**

```bash
git add <changed files>
git commit -m "fix(seller): close account-state audit findings"
```

### Task 3: Catalog, listing review, CSV import, and inventory audit

**Files:**
- Audit: `apps/seller/src/app/products/**`, `inventory/**`, `issues/**`
- Audit: `apps/seller/src/components/products/**`, `products-table.tsx`
- Audit: `packages/database/src/services/{seller-catalog,inventory,listing-health}.ts`
- Modify and test: exact files named by confirmed findings.

**Interfaces:**
- Consumes: current Seller actor, `catalog.manage`, `pricing.manage`, `inventory.manage`, listing approval state, stock reservations.
- Produces: seller-scoped create, edit, archive, restore, CSV, stock, and health behavior with review-safe transitions.

- [ ] **Step 1: Add a failing regression or PostgreSQL test for each confirmed defect**

Cover cross-seller IDs, material edit re-review, reserved stock floor, duplicate SKU behavior, channel/currency semantics, CSV authorization, and idempotent retry where the finding applies.

- [ ] **Step 2: Verify RED**

Run the narrow test and record the exact assertion failure.

- [ ] **Step 3: Implement the minimal service/action fix**

Keep the durable actor and Seller recheck inside the transaction when persistence is involved.

- [ ] **Step 4: Verify GREEN with PostgreSQL**

Run: `pnpm --filter @avenick/seller test` and the named PostgreSQL suite under `TEST_DATABASE_URL`/`DATABASE_URL`.

Expected: focused test, Seller unit suite, and PostgreSQL suite pass.

- [ ] **Step 5: Commit the module**

```bash
git add <changed files>
git commit -m "fix(seller): close catalog and inventory audit findings"
```

### Task 4: Orders, shipments, returns, and fulfilment audit

**Files:**
- Audit: `apps/seller/src/app/{orders,shipments,returns}/**`
- Audit: `packages/database/src/services/{orders,seller-order-projections,seller-fulfillment,seller-shipments,customer-returns}.ts`
- Modify and test: exact files named by confirmed findings.

**Interfaces:**
- Consumes: Seller-owned OrderItem lines, shipment version, return transition state.
- Produces: seller-only fulfilment with idempotent shipment creation, stale-version protection, and valid return transitions.

- [ ] **Step 1: Add failing tests for each confirmed workflow defect**

Use real PostgreSQL for lock, uniqueness, aggregate status, and retry behavior. Use a focused action test for presentation mapping.

- [ ] **Step 2: Verify RED**

Run the named test and capture the pre-fix failure.

- [ ] **Step 3: Implement the minimal fix**

Preserve advisory/row lock order and seller/order item scoping documented by the services.

- [ ] **Step 4: Verify GREEN**

Run the focused tests, full Seller tests, and named PostgreSQL tests.

- [ ] **Step 5: Commit the module**

```bash
git add <changed files>
git commit -m "fix(seller): close fulfilment audit findings"
```

### Task 5: RFQs, quotes, messages, and support audit

**Files:**
- Audit: `apps/seller/src/app/{quotes,messages,support}/**`
- Audit: `packages/database/src/services/{rfq,seller-rfq-read,support}.ts`
- Modify and test: exact files named by confirmed findings.

**Interfaces:**
- Consumes: seller invitation scope, quote version/deadline/award state, support organization scope.
- Produces: authorized quote submission, accurate history, correct currency totals, and seller/admin/buyer conversation consistency.

- [ ] **Step 1: Add failing tests for confirmed authorization, state, and display defects**

Use PostgreSQL for quote ownership, deadline, concurrency, and support scope. Use a unit test only for pure presentation semantics.

- [ ] **Step 2: Verify RED**

Run each focused test and capture the expected failure.

- [ ] **Step 3: Implement the minimal fix in the service or action**

Do not infer Seller identity from request payloads or thread display fields.

- [ ] **Step 4: Verify GREEN**

Run focused tests, Seller suite, and applicable RFQ/support PostgreSQL suites.

- [ ] **Step 5: Commit the module**

```bash
git add <changed files>
git commit -m "fix(seller): close quote and support audit findings"
```

### Task 6: Documents, product compliance, settings, and privacy audit

**Files:**
- Audit: `apps/seller/src/app/{documents,compliance,settings}/**`
- Audit: `packages/database/src/services/{seller-documents,product-compliance,seller-settings}.ts`
- Audit: `apps/seller/src/app/products/product-documents/**`
- Modify and test: exact files named by confirmed findings.

**Interfaces:**
- Consumes: private object-key prefix, document status, owner-only bank mutation, encrypted profile fields.
- Produces: seller-scoped upload/view/renew, product-document authoring, and PII-safe settings behavior.

- [ ] **Step 1: Add failing tests for each confirmed key, field, capability, or expiry defect**

Include cross-seller document IDs, private URL behavior, invalid validity ranges, and bank-role boundaries.

- [ ] **Step 2: Verify RED**

Run the focused test and record the failure.

- [ ] **Step 3: Implement the minimal fix**

Keep sensitive values out of audit payloads and derive key prefixes server-side.

- [ ] **Step 4: Verify GREEN**

Run focused, full Seller, and relevant PostgreSQL tests.

- [ ] **Step 5: Commit the module**

```bash
git add <changed files>
git commit -m "fix(seller): close document and settings audit findings"
```

### Task 7: Finance, dashboard, analytics, performance, and reports audit

**Files:**
- Audit: `apps/seller/src/app/{payouts,invoices,commission,dashboard,analytics,performance,reports}/**`
- Audit: `packages/database/src/services/{finance,settlements,products,seller-traffic,seller-settings}.ts`
- Modify and test: exact files named by confirmed findings.

**Interfaces:**
- Consumes: Seller-scoped financial rows, recorded currency, traffic windows, performance history.
- Produces: figures and unavailable states with correct scope, currency, and denominator semantics.

- [ ] **Step 1: Add failing tests for each confirmed calculation or disclosure defect**

Check zero/partial history, multiple currencies, pending settlements, invoices, and report scope.

- [ ] **Step 2: Verify RED**

Run the focused test and record the failure.

- [ ] **Step 3: Implement the minimal fix**

Keep read models Seller-scoped and make insufficient or missing data explicit.

- [ ] **Step 4: Verify GREEN**

Run focused, Seller suite, database tests, and production Seller build.

- [ ] **Step 5: Commit the module**

```bash
git add <changed files>
git commit -m "fix(seller): close reporting and finance audit findings"
```

### Task 8: Navigation, accessibility, recovery, localization, and release declarations

**Files:**
- Audit: `apps/seller/src/components/**`, `messages/**`, `ops/release/frontend-availability.json`
- Audit: `packages/e2e/playwright/**` Seller coverage
- Modify and test: exact files named by confirmed findings.

**Interfaces:**
- Consumes: granted capabilities, translated keys, route metadata, availability declarations.
- Produces: truthful navigation and declarations, usable keyboard/mobile flows, and actionable error recovery.

- [ ] **Step 1: Add failing tests for each confirmed user-facing defect**

Cover denied-route recovery, missing capability messages, keyboard labels, empty states, and stale availability declarations.

- [ ] **Step 2: Verify RED**

Run the focused component/unit or browser test and record the failure.

- [ ] **Step 3: Implement the minimal fix**

Keep unavailable features explicit; do not advertise an integration that is not present.

- [ ] **Step 4: Verify GREEN**

Run Seller unit tests, frontend contracts, message-key tests, and targeted browser journeys.

- [ ] **Step 5: Commit the module**

```bash
git add <changed files>
git commit -m "fix(seller): close usability and release-truth findings"
```

### Task 9: Whole-Seller verification, Ponytail pass, and audit report

**Files:**
- Modify: `docs/architecture/SELLER_MODULE_AUDIT_2026-12-26.md`
- Review: every change since `25d61a48e329cba6dc619dd19167486f5c7c36fa`

**Interfaces:**
- Consumes: module ledgers, commits, and verification logs.
- Produces: final Seller disposition, verified fixes, explicit limits, and deployment boundary.

- [ ] **Step 1: Run the full verification set**

Run: `pnpm --filter @avenick/seller test`, `pnpm --filter @avenick/seller typecheck`, `pnpm --filter @avenick/seller lint`, `pnpm test:frontend-contracts`, `pnpm --filter @avenick/seller build`, and the named PostgreSQL suites.

Expected: all applicable commands exit 0; skipped tests and required environment are documented.

- [ ] **Step 2: Run Ponytail review on the branch diff**

List only complexity findings: `delete`, `stdlib`, `native`, `yagni`, or `shrink`. Apply no unrelated simplification.

- [ ] **Step 3: Obtain an independent whole-branch review**

Use the most capable available reviewer with the spec, plan, diff, and ledger. Regrade findings by user effect and fix all Critical/Important findings in one tested pass.

- [ ] **Step 4: Update the audit report with exact evidence and limits**

Include route coverage, test counts, PostgreSQL evidence, browser evidence, unresolved findings, and the distinction between the reviewed branch and production.

- [ ] **Step 5: Commit the final report**

```bash
git add docs/architecture/SELLER_MODULE_AUDIT_2026-12-26.md
git commit -m "docs: record seller module audit evidence"
```
