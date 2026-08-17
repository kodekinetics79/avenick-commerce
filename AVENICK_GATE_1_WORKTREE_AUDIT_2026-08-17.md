# Avenick Commerce — Gate 1 Current-State Audit (Working-Tree Scope)

**Audit date:** 17 August 2026
**Auditor:** Current-State Audit Team (single-operator execution)
**Verdict:** **NO-GO**

---

## 0. Scope warning — read before citing this report

This report **does not satisfy PROMPT 00 as written.** PROMPT 00 targets
`main / 803138cf80c28189a07b2728e22ab13a5579e936`. The product owner directed the audit at the
local working tree instead. Those are materially different codebases.

| Identity | PROMPT 00 target | This audit |
|---|---|---|
| Repository | `kodekinetics79/avenick-commerce` | same |
| Branch | `main` | `main` |
| Commit | `803138cf80c28189a07b2728e22ab13a5579e936` | `22b8a93dd53bc43fd5265d76b11fc14194b79943` |
| Relationship | — | **188 commits behind**, 0 ahead |
| Tree state | clean commit | **57 uncommitted entries** on top |

Because the audited tree is dirty, it has no citeable SHA. Fingerprint recorded for
re-identification:

```
HEAD                  22b8a93dd53bc43fd5265d76b11fc14194b79943
branch                main
tracked-diff-sha256   cf456011262bd87ffde9a35b6f13399a0b3bcd32933d56bfab083e7bf6b77253
untracked-list-sha256 a04e9277093f73df80596c217580e1c9d37b4b1a3344a623b9056c555cca5d1f
dirty-entries         57
audit-time            2026-08-17T19:26:23Z
```

**The single most important finding in this report is that this tree is not the product.**
See §3. Every other finding is subordinate to that.

### Cited prior evidence does not exist

`AVENICK_GATE_1_CURRENT_STATE_SDET_REPORT_2026-08-17.md` — recorded in the strategy document as
the evidence for PROMPT 00's NO-GO — is **absent from the working tree, absent from the target
SHA, and absent from every commit across all refs.** A repo-wide added-file history search
returns no match. If that artifact exists, it lives outside this repository and was not
available for review.

---

## 1. Repository and deployment inventory

### Workspace

pnpm + Turborepo monorepo. Three Next.js portals, nine shared packages.

| App | Pages | API routes |
|---|---:|---:|
| `apps/customer` | 35 | 22 |
| `apps/seller` | 23 | 9 |
| `apps/admin` | 43 | 19 |

Packages: `auth`, `config`, `database`, `email-templates`, `observability`, `types`, `ui`, `utils`.

### Deployment topology (`render.yaml`)

Split architecture — Vercel hosts frontends, Render hosts backend runtime, Neon is the single
PostgreSQL system of record.

| Service | Region | Plan | Health | Auto-deploy |
|---|---|---|---|---|
| `avenick-customer` | frankfurt | starter | `/api/health` | on |
| `avenick-seller` | frankfurt | starter | `/api/health` | on |
| `avenick-admin` | frankfurt | starter | `/api/health` | on |
| `avenick-db-backup` (cron 02:00 UTC) | frankfurt | starter | — | — |

`NEXTAUTH_URL` values declared: `avenick.vercel.app`, `avenick-seller.vercel.app`,
`avenick-admin.vercel.app`. Local Vercel link: project `avenick-commerce-admin`
(`prj_PLSMSZW0iDkmRjBKEbyWPZN9R37k`).

Migrations run via `preDeployCommand` (build machines cannot reach the DB). `plan: starter` is
annotated in-file as spinning down on idle and being OOM-prone during builds — a stated
reliability constraint on all three portals.

### Deployment identity conflict — DEFECT

`autoDeploy: true` on `main` means the **deployed runtime tracks `origin/main` (`803138c`), not
this audited tree.** Any runtime observation would therefore describe different code than this
report analyses. Under evidence rule 5 the two must not be blended, which is why no runtime
evidence appears here.

---

## 2. Evidence types obtained — and not obtained

Rule 5 requires evidence classes stay separate. Stated plainly:

| Evidence class | Status | Basis |
|---|---|---|
| Source present | **OBTAINED** | Direct file inspection of the working tree |
| Automated test pass | **NOT OBTAINED** | Not run — see below |
| Deployed runtime pass | **NOT OBTAINED** | Runtime tracks a different commit (§1) |
| Chrome journey pass | **NOT OBTAINED** | No browser tooling exists — see below |
| External-provider certification | **NOT OBTAINED** | Out of reach of this session |

**No Chrome journey evidence exists in this audit.** The repository contains no Playwright,
Puppeteer, or Cypress dependency in any `package.json`, and no browser driver binary. The
three-portal Chrome inspection PROMPT 00 requires **could not be performed at all**. Every
journey-level classification below is therefore `NOT TESTED`, never `VERIFIED BUILT`. No page,
health check, or passing unit test in this report should be read as a completed customer journey.

**Tests were deliberately not executed.** PROMPT 00 forbids editing data.
`packages/database/src/__tests__/services.integration.test.ts` writes to a live database, and CI
provisions a throwaway Postgres for exactly this reason. Running the suite locally would have
mutated the dev database, so the suite was read, not run.

### CI definition (`.github/workflows/ci.yml`)

Single workflow, triggered on push/PR to `main`. Gate order: install → `db:deploy` → `typecheck`
→ `lint` → `test` → `build`, on Node 22 against a `postgres:15-alpine` service container.
**The CI definition is sound.** No CI run for this dirty tree exists or can exist — uncommitted
work is never pushed, so this tree has never passed the gate it declares.

---

## 3. Headline finding — the audited tree predates the commerce core

The 188 absent commits are not incidental. They contain the entire governed-commerce build-out.
Measured two ways:

### Test surface

| Tree | Test files |
|---|---:|
| Target SHA `803138c` | **62** |
| Audited working tree | **16** (8 committed + 8 untracked) |

Of the 16 present, 8 exist **only** as uncommitted working-tree files. `apps/seller`,
`apps/admin`, `packages/ui`, and `packages/types` have **zero tests** in this tree.

### Service layer (`packages/database/src/services/`)

Present at target SHA but **ABSENT** from the audited tree — 16 services:

| Missing service | Capability it implements |
|---|---|
| `secure-checkout.ts`, `checkout-invariants.ts` | Server-authoritative checkout, commercial revalidation |
| `commerce-governance.ts` | Governed state transitions |
| `b2b-purchase-orders.ts` | Governed PO placement, maker/checker |
| `promotions.ts` | Promotion/coupon enforcement |
| `payments.ts` | Payment finalization, replay safety |
| `customer-returns.ts` | Return/refund accounting |
| `seller-fulfillment.ts`, `seller-order-projections.ts` | Seller isolation and scoped projections |
| `integrations.ts`, `integration-policy.ts`, `integration-routing.ts`, `integration-worker.ts`, `erp-adapter.ts` | Signed inbox/outbox, fencing, retry control plane |
| `pilot-catalog.ts` | Governed catalog import |
| `demo-product-enrichment.ts` | Catalog enrichment |

**Every single pillar on the strategy document's "What to retain" list is missing from the
audited tree.** Server-authoritative checkout, maker/checker approvals, seller isolation,
concurrency/idempotency, refund/commission/payout accounting, promotion enforcement, and the
integration control plane were all built in the commits this tree does not have.

**Consequence:** this audit cannot produce a meaningful verdict on Avenick's actual capability
posture. It characterises a historical snapshot plus unreviewed local edits. The defects in §5
are real *in this tree*; most are already fixed upstream.

---

## 4. Role matrix

Roles in schema: `CONSUMER`, `COMPANY_ADMIN`, `COMPANY_BUYER`, `COMPANY_APPROVER`,
`SELLER_OWNER`, `SELLER_STAFF`, `ADMIN`, `SUPER_ADMIN`.

Enforcement is via `createMiddleware(portal, auth)` from `@avenick/auth/middleware`, with a
broad matcher and an explicit public allow-list per portal.

| Portal | Public (unauthenticated) surface | Everything else |
|---|---|---|
| customer | `/`, `/products`, `/search`, `/login`, `/register`, `/auth/*`, `/deals`, `/brands`, `/cart`, `/wishlist`, `/categories`, `/returns`, `/support`, `/privacy`, `/terms`, `/cookies`, `/status` | Auth required; redirect to `/login` with `callbackUrl` |
| seller | `/login`, `/onboarding` | Auth required |
| admin | `/login` | Auth required |

`/checkout` is **not** public — correctly authenticated. Middleware denies APIs with JSON 401/403
and pages with a redirect, and fails closed on role mismatch (`/login?error=forbidden`).

**Authorization is enforced but inconsistently implemented.** Two patterns coexist: a
`guarded({ auth, roles })` helper (e.g. `apps/admin/src/app/api/admin/users/route.ts:12`) and
hand-rolled session/role checks (e.g. `apps/admin/src/app/api/admin/sellers/route.ts:8-10`).
Both enforce correctly where sampled; the divergence is a maintenance risk, not a live hole.

---

## 5. Defect register

Severity reflects impact **in the audited tree**. "Upstream" indicates whether the target SHA
appears to address it.

### D-01 — CRITICAL — Working credential pairs published on all three login pages

| | |
|---|---|
| Evidence | `apps/admin/src/app/login/page.tsx:53` — `admin@avenick.test · Password123!` |
| | `apps/customer/src/app/login/page.tsx:65` — `buyer@avenick.test · Password123!` |
| | `apps/seller/src/app/login/page.tsx:53` — `seller@avenick.test · Password123!` |
| Exposure | Rendered on the **unauthenticated** login page of every portal, including admin |
| Impact | Anyone reaching the admin login is handed admin credentials in plain text |
| Upstream | Not verified as fixed |

This is quarantine item #1 in the strategy document and it is **live in this tree**.

### D-02 — CRITICAL — Seller boundary not enforced on order creation

| | |
|---|---|
| Evidence | `packages/database/src/services/orders.ts:109` fetches products by `id: { in: productIds }` with **no seller predicate** |
| | `packages/database/src/services/orders.ts:135` writes client-supplied `sellerId` straight onto the order item |
| Failure scenario | An authenticated buyer POSTs `/api/orders` with a genuine `productId` and an **arbitrary** `sellerId`. The server never checks the product belongs to that seller. |
| Blast radius | `accrueCommissions` (`orders.ts:35-45`) accrues commission against the injected seller; `getOrdersForSeller` (`orders.ts:324`) filters on `items: { some: { sellerId } }`, so the victim seller sees an order for a product they never listed |
| Impact | Cross-tenant data injection plus corrupted commission accounting |
| Upstream | Addressed by `b98d6cb fix(marketplace): enforce seller and catalog boundaries` |

### D-03 — CRITICAL — Mock payment mints PAID orders with no environment gate

| | |
|---|---|
| Evidence | `apps/customer/src/app/api/orders/route.ts:60,66-72` |
| Behaviour | `paymentMethod` is optional and **defaults to `MOCK`**; `MOCK` immediately sets `paymentStatus: PAID`, `status: CONFIRMED`, writes a `Payment` row, and accrues commissions |
| Failure scenario | Any authenticated user in **any** environment, including production, creates fully-paid confirmed orders without a payment rail |
| Mitigating | The UI labels it honestly — "Test payment (pilot) — Places the order, no card is charged" (`checkout/page.tsx:19`) |
| Gap | The honesty is **client-side only**. There is no server-side environment gate. |
| Upstream | Addressed by `97ee87e fix(checkout): harden order API and gate pilot payments` |

### D-04 — HIGH — B2B order type is client-asserted and ungoverned

| | |
|---|---|
| Evidence | `apps/customer/src/app/api/orders/route.ts:19` — `type: z.enum(["B2C","B2B"]).default("B2C")` |
| Failure scenario | A consumer POSTs `type: "B2B"`. With `commerce-governance.ts` and `b2b-purchase-orders.ts` absent (§3), nothing verifies company membership, approval policy, or PO routing |
| Impact | B2B pricing tiers resolve for a caller with no company relationship; governed purchasing is bypassed entirely |
| Upstream | Addressed by `50e7b01`, `0a10fd3` (require governed B2B orders, route B2B carts through POs) |

### D-05 — HIGH — Fabricated discounts presented to customers

| | |
|---|---|
| Evidence | `apps/customer/src/app/deals/page.tsx:20-24` — `dealDiscount()` hashes the SKU to invent a 10/15/20/25% discount |
| | In-file admission: *"Stable, illustrative discount per product (no discount model in schema yet)"* |
| Rendering | Fabricated `originalPrice` shown struck-through against a computed `price`; hero reads *"Save up to 25% on top products"*; cards carry `badge="SALE"` (`deals/page.tsx:104`) |
| Schema check | No product-level discount or compare-at field exists. `discountAmount` (`schema.prisma:919`) belongs to order/promotion tables, not catalog display pricing |
| Impact | Invented savings claims on a public customer surface — direct breach of rule 7 and a consumer-protection exposure |

### D-06 — HIGH — Unsupported trust claims hardcoded on every product page

| | |
|---|---|
| Evidence | `apps/customer/src/app/products/[slug]/page.tsx:231-233` — a literal array rendered for **every** product |
| Claims | `Verified Supplier` · `Free 200+ AED` · `14-day returns` |
| Contradiction | A real seller-tier model exists and is rendered 26 lines later (`:259`, `seller.tier === "VERIFIED"`). The hardcoded badge asserts verification for **all** sellers regardless of actual tier |
| Impact | Delivery, returns, and supplier-verification claims with no backing model |

### D-07 — HIGH — Escrow protection claimed in Terms with zero implementation

| | |
|---|---|
| Evidence | `apps/customer/src/app/terms/page.tsx:101` (EN) and `:107` (AR) |
| Claim | *"Avenick operates escrow protection. Payments are released to suppliers only after delivery is successfully verified or within the inspection window (typically 3 business days from receipt)."* |
| Verification | `escrow` appears **nowhere** in `schema.prisma`, `packages/database/src`, or any app source — only in these two Terms lines |
| Impact | A binding legal commitment in published Terms, in two languages, with no supporting system |

### D-08 — MEDIUM — Status page fails open to "operational"

| | |
|---|---|
| Evidence | `apps/customer/src/app/status/page.tsx:61` — `const overall = error ? "down" : (data?.status ?? "operational")` |
| Behaviour | Genuine improvement over a hardcoded banner: transport errors correctly render "down". But a 200 response **missing** a `status` field defaults to `operational` |
| Impact | A malformed or partially-degraded health response is reported to the public as "All systems operational" (`:80`) |

### D-09 — MEDIUM — Stale hardcoded production domains

| | |
|---|---|
| Evidence | `apps/customer/src/lib/backend.ts:11` → `https://avenick-commerce.onrender.com` |
| | `apps/seller/src/lib/backend.ts:9` → `https://avenick-seller.onrender.com` |
| | `apps/admin/src/lib/backend.ts:9` → `https://avenick-admin.onrender.com` |
| Conflict | `render.yaml` declares the portals at `*.vercel.app`. These `.onrender.com` literals are the **production fallback** when `NEXT_PUBLIC_BACKEND_URL` and `RENDER_EXTERNAL_URL` are unset |
| Related | HEAD commit `22b8a93 fix(customer): prevent frontend self-fetch crash` touches all three files — the self-fetch failure mode is live history, not theory |

### D-10 — MEDIUM — Admin surfaces with no data path

Pages with neither a database import nor an API fetch, several carrying hardcoded arrays:

| Portal | Route | Signal |
|---|---|---|
| admin | `/automation` | no DB, no fetch |
| admin | `/deals` | no DB, no fetch, 1 literal array |
| admin | `/quotes` | no DB, no fetch, 2 literal arrays |
| admin | `/returns` | no DB, no fetch, 2 literal arrays |
| admin | `/shipments` | no DB, no fetch, 1 literal array |
| admin | `/ai-insights` | no DB, no fetch, 2 literal arrays |
| seller | `/quotes`, `/quotes/submit` | no DB, no fetch |

This matches the strategy document's "hardcoded Admin automation/deals/quotes/returns/shipments"
item precisely. Corroborating structural signal: admin ships **43 pages against 19 API routes**,
and no API route exists for automation, deals, quotes, or shipments.

*Method note:* this classification inspects `page.tsx` only and does not follow imported child
components. Treat as **PARTIAL / needs per-page confirmation**, not settled fact. `/deals` and
`/brands` on the customer portal were confirmed by hand and are genuinely data-backed — so the
heuristic does over-flag.

---

## 6. Misleading and demo-content inventory

Reconciled against the strategy document's quarantine list. **Three items are already
remediated** — recording that matters as much as recording failures.

| # | Quarantine item | Status in this tree |
|---|---|---|
| 1 | Public credential pairs | **PRESENT — CRITICAL** (D-01) |
| 2 | False "All systems operational" | **LARGELY REMEDIATED** — now driven by a live endpoint; residual fail-open default (D-08) |
| 3 | Stale/dead domain references | **PRESENT** (D-09) |
| 4 | Empty Deals navigation | **REMEDIATED** — `/deals` fetches live catalog. **But** it now fabricates discounts (D-05), which is worse than empty |
| 5 | Broken Brands navigation | **REMEDIATED** — `/brands` is backed by `/api/brands` with a truthful empty state |
| 6 | Hardcoded Admin automation/deals/quotes/returns/shipments | **PRESENT** (D-10) |
| 7 | Unsupported HOT/NEW, Verified Supplier, delivery, returns, RFQ SLA, comparison claims | **PARTIALLY PRESENT** (D-06). `HOT`/`NEW` badge variants exist in `product-card.tsx:30,69-70` but are **never rendered** — dead code. Only `SALE` is used, on the fabricated `/deals` page |
| 8 | Inert controls that appear actionable | **NOT ASSESSED** — requires Chrome journeys (§2) |
| 9 | Buyer registration mislabeled as seller acquisition | **PRESENT** — `apps/customer/src/app/brands/page.tsx:59` markets *"Join Avenick Commerce as a verified seller"* from the customer storefront |

Additional demo residue: 24 `placehold.co` image references across app source.

---

## 7. Security, tenancy, and integration assessment

### Verified present (source-level only — not runtime-proven)

- **Payment webhook signature verification** — `apps/customer/src/app/api/payments/webhook/route.ts:12-34`. HMAC-SHA256, constant-time comparison via `crypto.timingSafeEqual`, length-checked, and **fails closed when the secret is unset**. Correctly implemented.
- **Server-authoritative pricing** — `orders.ts:70-71` explicitly refuses caller-supplied `unitPrice`; tiers resolve from the catalog (`resolveUnitPrice`, `orders.ts:86-95`). Price tampering is blocked.
- **Idempotency** — `Idempotency-Key` header dedupes on `userId_idempotencyKey`, returning the original order (`api/orders/route.ts:38-48`).
- **Rate limiting** — `checkRateLimit(RATE_LIMITS.orderCreate, …)` with a `Retry-After` header on 429.
- **Conditional stock decrement** — `orders.ts:185` guards with `reservedQty: { lte: s.qty - want }`, giving optimistic-concurrency protection against oversell.
- **Middleware fails closed** on both authentication and role mismatch.

### Gaps

| Area | Finding |
|---|---|
| Tenancy | Seller boundary unenforced at order creation (D-02) — the most serious isolation defect in this tree |
| Governance | B2B mode self-asserted by the client (D-04); no maker/checker path exists here (§3) |
| Payments | Mock rail mints PAID orders with no environment gate (D-03) |
| Integrations | **No integration control plane exists in this tree.** All five integration services and the ERP adapter are absent (§3). Signed inbox/outbox, fencing, and retry are not assessable |
| Test coverage | Zero tests for `apps/seller`, `apps/admin`, `packages/ui`, `packages/types` |
| Consistency | Two divergent authorization idioms across admin APIs (§4) |

---

## 8. Capability classification

Per PROMPT 00's required taxonomy, **for the audited tree only**.

| Capability | Classification | Basis |
|---|---|---|
| Catalog browse / product detail | PARTIAL | Data-backed, but carries unsupported trust claims (D-06) |
| Brands navigation | VERIFIED BUILT (source) | API-backed with truthful empty state |
| Deals / promotions | **MISLEADING** | Live data, fabricated discounts (D-05) |
| Cart / wishlist | NOT TESTED | Client-store based; no journey evidence |
| Checkout — pricing authority | VERIFIED BUILT (source) | Server-resolved prices, no client trust |
| Checkout — payment | **BACKEND ONLY / UNSAFE** | Mock rail only, ungated (D-03) |
| Order creation — seller attribution | **DEFECTIVE** | Cross-tenant injection (D-02) |
| B2B governed purchasing | **ABSENT** | Governing services not in tree (§3) |
| B2B RFQ / quotes | PARTIAL | `rfq.ts` present; seller-side quote pages are shells (D-10) |
| Promotions / coupons | **ABSENT** | `promotions.ts` not in tree |
| Returns / refunds | **ABSENT** | `customer-returns.ts` not in tree |
| Seller fulfilment / isolation | **ABSENT** | Both seller services not in tree |
| Integration / ERP control plane | **ABSENT** | Five services + adapter not in tree |
| Admin automation / deals / quotes / shipments | **UI SHELL** | No data path, no API (D-10) |
| Admin users / sellers / finance / audit | PARTIAL | DB-backed and role-guarded; not journey-verified |
| Payment webhook ingress | VERIFIED BUILT (source) | Signature verification correct |
| Observability / health | PARTIAL | Endpoints and OTEL wiring present; unverified at runtime |
| **All customer journeys, all portals** | **NOT TESTED** | No browser tooling exists (§2) |

---

## 9. Cross-functional decisions

**CTO / Product Owner.** NO-GO, and the audit target must be corrected before Gate 1 is
re-attempted. Auditing a tree 188 commits behind the deployed runtime produces findings that are
largely historical. D-01 (published admin credentials) and D-02 (cross-tenant seller injection)
are the only items warranting immediate action irrespective of tree choice, because both may
persist upstream and neither is expensive to verify.

**CIO / Security / Platform.** Three CRITICALs in one tree. D-01 is the priority: admin
credentials rendered on an unauthenticated page defeat every downstream control. D-02 breaks
tenancy and corrupts commission accounting simultaneously — a financial-integrity issue, not
only a security one. Deployment identity is itself a control weakness: `autoDeploy: true` on
`main` with a local checkout 188 commits behind means no operator can reason reliably about what
is running.

**Sales Director / Sales Engineering.** This tree is **not demonstrable**. `/deals` shows
invented savings, every product page claims unverified supplier status plus free delivery and
14-day returns, and Terms promises escrow that does not exist. Demonstrating any of these to a
prospect creates commitments the platform cannot honour. Admin automation, deals, quotes,
returns, and shipments are shells and must not appear in any demo path.

**NPD / Commerce SME.** The 43-page / 19-route admin ratio shows navigation breadth far ahead of
implemented capability. The strategy document's "rethink navigation breadth and duplicate
real/fake modules" item is confirmed by structural evidence. Positioning stays hybrid B2B+B2C;
nothing in this tree suggests drift toward a marketplace clone.

**SDET.** Independent verification is **not satisfiable at this tree**. No Chrome evidence was
obtainable; the test suite could not be run without violating the no-data-edit constraint; and
this tree has never passed its own CI, since uncommitted work is never pushed. 16 test files
against the target's 62, with four workspaces at zero coverage, is not a defensible baseline for
a release gate.

---

## 10. Release verdict

**NO-GO.**

Independently sufficient grounds:

1. **Scope invalidity** — the audited tree is not the deployed product and lacks every "What to retain" pillar (§3).
2. **Three CRITICAL defects** — D-01, D-02, D-03.
3. **No journey evidence of any kind** — no browser tooling exists (§2); rule 4 forbids treating pages or unit tests as journeys.
4. **Customer-facing claims that are not true** — D-05, D-06, D-07.
5. **Prior gate evidence unlocatable** — the cited PROMPT 00 report does not exist in this repository (§0).

Per rule 8, none of this is waivable by design polish.

---

## 11. Recommended next gated prompt

**PROMPT 00-R — Target-Correct Current-State Audit.**

Rationale: PROMPT 00's intent was never satisfied. This report characterises the wrong tree, by
explicit direction, and says so. Re-running against the intended target is a prerequisite to any
Gate 1 decision.

Preconditions before PROMPT 00-R is executed:

1. **Resolve the 57 uncommitted entries.** They include new B2B navigation and workspace modules, a catalog component directory, 8 test files, and an unapplied migration (`20260730234500_enforce_catalog_display_price_uniqueness`). Decide: commit to a branch, or discard. They must not remain as unreviewed drift.
2. **Fast-forward `main` to `803138c`,** or state a different audit target explicitly.
3. **Produce or explicitly void the missing PROMPT 00 evidence artifact.** A NO-GO recorded against an artifact that cannot be produced is not an auditable gate result.
4. **Provision browser tooling.** Without Playwright or equivalent, no prompt in this sequence can ever produce Chrome journey evidence, and every journey claim will remain `NOT TESTED` indefinitely. This is the binding constraint on the whole governance model.
5. **Triage D-01 and D-02 against `803138c` immediately** — independent of the audit, since both may persist upstream.

Do not build features, and do not merge, until PROMPT 00-R reports and its gate is approved.
