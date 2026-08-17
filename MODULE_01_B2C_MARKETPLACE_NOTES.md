# Module 1: B2C Marketplace

## Status: Complete

> Production-readiness is being revalidated feature by feature. The status above
> reflects the original UI/demo scope, not final production certification.

## Feature Completion — Catalog Price-Range Filtering (2026-07-30)

- Product-list price ranges are now enforced by the database query rather than
  only appearing in the browser URL.
- Bounds use the active AED B2C price applicable at quantity one; the upper
  bound is exclusive so adjacent ranges do not overlap.
- The `AED 500+` range is genuinely open-ended.
- Invalid prices, unsafe pagination values, and oversized searches return a
  `400` response before reaching Prisma.
- Product prices are returned in deterministic quantity-tier order.
- A database migration prevents overlapping active quantity-one prices for the
  same product/variant, channel, and currency, keeping the display price stable
  whether or not a range filter is active.
- Focused query-contract tests pass; customer and database source type-checks
  pass (the database package's existing `rootDir`/seed tsconfig issue remains
  outside this feature).

## Feature Completion — Product Card Visual Redesign (2026-07-30)

- Rebuilt the shared card as a premium commerce surface with restrained,
  fine-pointer-only 3D depth and an opaque progressive-enhancement baseline.
- Removed nested interactive markup, duplicate keyboard stops, hover-only touch
  actions, fabricated ratings, unconditional delivery claims, and unsupported
  homepage HOT/NEW badges.
- Added 44px wishlist/cart targets, persistent touch actions, localized English
  and Arabic control names/statuses, truthful unknown-rating handling, RTL-safe
  names, tabular prices, and wrapping narrow layouts.
- Added semantic surface/motion tokens plus reduced-motion, reduced-transparency,
  high-contrast, forced-colors, dark-mode, and unsupported-blur fallbacks.
- Cart and wishlist navigation now preserve canonical product slugs; legacy
  slugless entries fall back to SKU search instead of broken product-ID URLs.
- Independent design/accessibility and frontend architecture consultants approved
  the implementation with no remaining blockers. Rendered browser-matrix QA is
  still required because the in-app preview connection was unavailable locally.

## Feature Completion — Catalog and Search Discovery Redesign (2026-07-30)

- Rebuilt `/products` around one canonical, shareable URL state for search,
  category, availability, price, sorting, and pagination; legacy `/search?q=`
  requests now redirect through the same capped, duplicate-safe normalizer.
- Added a restrained glass toolbar/search hero, opaque commerce surfaces,
  responsive two-column mobile results, localized English/Arabic content, RTL,
  dark/high-contrast/reduced-preference fallbacks, and fine-pointer-only depth.
- Desktop facets remain progressively enhanced links. Mobile facets use an
  accessible Radix bottom sheet with native controls, staged Apply/Cancel/Clear,
  focus management, a safe-area footer, localized names, and 44px targets.
- Removed misleading page-local price sorting. Supported sorts are now the
  database-backed newest and name orderings.
- In-stock filtering and counting stay inside PostgreSQL with a correlated
  aggregate over direct and active-variant stock. Only the bounded current page
  of IDs reaches Node; reserved quantities are included in availability.
- Empty states, active chips, result announcements, and pagination recover to
  canonical URLs without losing unrelated filters.
- Product price-invariant migration was preflighted and deployed to the supplied
  Neon PostgreSQL database; no conflicting records were present.

## Changes Made

### New Files
- `apps/customer/src/stores/wishlist.ts` — Zustand + persist store for wishlist (replaces MOCK_WISHLIST_PRODUCTS)

### Updated Files

| File | Changes |
|---|---|
| `components/products/product-card.tsx` | Wishlist heart button, star rating display, discount badge, delivery badge, `type="button"` fix |
| `app/products/page.tsx` | Filter sidebar (categories, price range, in-stock), sort dropdown, pagination, better empty state |
| `app/products/[slug]/page.tsx` | Fixed bad fetch pattern (now uses `useEffect`), tabs (Description/Specs/Reviews/Shipping), mock reviews, B2B pricing grid, trust badges, related seller info, wishlist button |
| `app/cart/page.tsx` | Free shipping progress (segment bars, no inline styles), promo code input (AVENICK10 = 10% off), save-for-later, delivery estimate, better empty state |
| `app/wishlist/page.tsx` | Now reads from Zustand store (real state), Add All to Cart, remove from wishlist |
| `app/search/page.tsx` | Popular searches, category browse, better empty state with suggestions |

## Verification

- [x] Customer catalog/query/inventory tests: 30 passed
- [x] Database catalog contract tests: 8 passed
- [x] Customer TypeScript type-check
- [x] Customer ESLint
- [x] Production Next.js build
- [x] Git whitespace/error check
- [x] Independent product/design, frontend architecture, and security code review
- [ ] Rendered browser matrix and axe scan (preview bootstrap unavailable in the
      current environment)

## Known Limitations
- Product-detail review content remains mocked; catalog cards do not fabricate a
  rating when verified rating data is unavailable.
- Wishlist is client-side only (not persisted to DB) — requires auth + API integration
- Promo code is hardcoded for demo (AVENICK10)
- Product detail still client-rendered — could be improved with server component + API route returning full data
- Global database-level price sorting remains a separate catalog-discovery
  feature and is intentionally not offered in the current sort control.

## MySQL Schema Notes (Future)
```sql
CREATE TABLE product_reviews (
  id VARCHAR(36) PRIMARY KEY,
  product_id VARCHAR(36) NOT NULL,
  user_id VARCHAR(36) NOT NULL,
  rating TINYINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  title VARCHAR(200),
  body TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_product (product_id)
);

CREATE TABLE wishlists (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  product_id VARCHAR(36) NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_user_product (user_id, product_id)
);

CREATE TABLE promo_codes (
  id VARCHAR(36) PRIMARY KEY,
  code VARCHAR(50) UNIQUE NOT NULL,
  discount_pct DECIMAL(5,2),
  discount_fixed DECIMAL(10,2),
  min_order DECIMAL(10,2),
  expires_at DATETIME,
  is_active TINYINT(1) DEFAULT 1
);
```

## Next Module
Proceed to Module 2: B2B Trade (companies, RFQs, quotes, approvals).
