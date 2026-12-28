# Customer portal E2E audit and remediation — 2026-12-28

Base: `a60ed339`  
Branch: `audit/customer-portal-e2e-20261228`  
Environment: disposable PostgreSQL `avenick_customer_audit_20261228`, local S3-compatible mock, production Next builds.

## Verdict

The customer portal's exercised journeys are functionally green after remediation. The audit covered all 56 customer pages, 59 API route modules, the customer components and their UI→action/API→service/Prisma→PostgreSQL paths. This verdict is local acceptance evidence; deployment and live third-party integrations are addressed separately below.

## Confirmed and fixed

| Area | Defect and resulting behavior |
|---|---|
| Catalogue | Repeated query parameters could crash listing/search/PDP; invalid pagination could claim a populated catalogue was empty. Inputs are normalized and stale pages resolve to the true final page. Consumer cards now show VAT-inclusive prices while business cards retain net prices. |
| PDP | Retained price rows could offer a disabled purchase channel. Desktop/mobile purchase controls now derive from server-returned B2C/B2B enablement and use quote/availability actions where purchasing is disabled. Approved public documents now remain reachable on quote-only listings without exposing private documents. |
| Discovery | Category search now preserves the selected category; suggestions no longer point at dismissed list options; brands exclude suspended/deleted sellers; status and view-beacon failures render/recover truthfully. |
| Promotions | Restored keyboard access to controls, independent drag handles, Arabic copy, reduced-motion behavior, valid step contrast, real image dimensions, and current-slide details. |
| Rendering | Server-rendered catalogue pages no longer call this deployment's own rate-limited public API. Direct service reads use the same redaction DTO, so external API throttling protects the catalogue without causing legitimate pages to return 500. |
| Cart | Guest carts survive auth resolution; A→B account switches retain isolation. Invalid/mixed commercial state fails closed. Mobile line layout remains readable. |
| Checkout | Attempt identity persists before submission and across reload, is scoped to owner and canonical intent, and retires on edits. Ambiguous response recovery yields one order, one stock reservation and one payment. Known variant/shipping failures return business refusals rather than 500. |
| Auth/account | Login/reset/invite/register forms submit credentials by POST and wait for hydration. Durable session revocation is enforced on orders, returns, exports, invoice XML, support and page gates. Credential text cannot leak into a URL. |
| Orders/returns | Personal/company order scope is durable; invoice references are visible where recorded. Returns are accounted per line: active and refunded quantities are consumed, rejected quantities released, remaining units can be returned later, and the per-order lock prevents over-claiming. |
| Export | Personal data export includes the subject's personal orders and current-company orders only, with explicit scope markers; former-company and other-member data are excluded. |
| B2B/RFQ/PO | Personal RFQs remain buyer-only/company-null; company RFQs use invitations; seller responses are visible to buyers. Awarded POs preserve negotiated values, approval/delivery snapshots and exact placement. |
| Retry safety | Personal RFQs and catalog POs now have durable creation identities. Same key + intent returns the existing record; changed intent conflicts; buyer/company/requester scopes cannot alias. |
| Copy/accessibility | Arabic page metadata and item names are localized; mobile quantity/layout overflow and consent/skip-link focus defects are fixed. |

## Wiring and database evidence

- Company RFQ → seller revisions → award → PO approval → placement was executed through real browser sessions and PostgreSQL. The placed order retained negotiated four-decimal prices, totals and delivery snapshot.
- Personal quote request → seller response → buyer acceptance was executed with `companyId = null`; it creates no company PO.
- Checkout recovery was executed through response loss/reload: one order, one reservation and one payment; the server re-priced from live catalogue data.
- Account/session boundaries, cross-company IDs, disabled channels, rejected/partial returns, invoice revocation and export scope have PostgreSQL regressions.
- The final migration is additive: `20261228030000_rfq_po_creation_idempotency`.

## Verification

| Gate | Result |
|---|---|
| Customer TypeScript | pass |
| Customer ESLint | pass |
| Customer Vitest | 1,550 passed |
| Database TypeScript | pass |
| Database Vitest on PostgreSQL | 768 passed |
| Contracts | 233 passed |
| Frontend destination/availability contracts | pass |
| Customer production build | pass |
| Public browser suite on production build | 142 passed, 4 intentional project skips |
| Authenticated browser project | 23 passed, 13 intentional skips |
| Commerce certifications (RFQ→PO and catalogue→orders) | 8 passed |
| Storefront matrix | 396/396 states: 200 response, valid h1/main, no document overflow, no axe violations, no console errors |
| Internal storefront links | 148/148 resolved |

## Evidence and limits

Detailed sub-audit evidence is retained under `/tmp/avenick-checkout-audit-20261228`, `/tmp/avenick-storefront-audit-20261228`, `/tmp/customer-b2b-audit-20261228`, `/tmp/customer-portal-audit-20261228`, `/tmp/customer-shared-boundary-20261228`, `/tmp/creation-idempotency-20261228` and generated Playwright artifacts.

No production data was mutated. Card/wallet payment initiation remains intentionally disabled and fails closed; bank transfer and pilot mock were exercised. No live email, ERP, bank settlement, tax authority, or external object-storage provider was contacted. Real-device, Safari/Firefox and screen-reader certification remain outside local evidence. Historical unitemized returns retain the conservative seller-wide claim because their per-line quantities cannot be reconstructed safely.
