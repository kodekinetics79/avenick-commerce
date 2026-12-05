# Avenick category browser design

Status: proposed design for user review; product implementation pending approval.

## Intent

Help Avenick buyers discover industrial products through a five-level category hierarchy. The user chose visual categories with progressive drill-down instead of an expandable category tree beside products. Prioritize a polished, credible store over exposing every historical bid record.

## Existing foundations and provenance

Inspected /Users/zackkhan/manzil at 8bd505d7 on feat/mobile-foundations. Category already has parentId and arbitrary-depth traversal. readPublicCategoryTree includes published discoverable products and their active ancestors. Category detail pages resolve descendants, render full breadcrumbs, show immediate child links, and offer RFQ when empty. Product listing has its existing filtering and pagination. Reuse these; no new category database model is needed.

Local port 13100 belongs to /private/tmp/avenick-portal-refresh-20261204/apps/customer at d5a83edc, not this checkout. Implementation must use an isolated branch/runtime with explicit baseline selection, preserve other worktrees, and identify its preview URL before browser verification. Production deployment is a separate step, not implied by creating a preview.

## Approaches

Chosen: visual department landing page with progressive child cards and breadcrumbs. It supports scanning and touch navigation while keeping each decision manageable. Alternative discussed: persistent expandable tree beside the product list; denser and less suitable as the primary mobile experience. Do not add five side-by-side panels or force five clicks when a user already knows a part number.

## Page and interaction design

1. Add /categories as the all-departments landing page. Preserve the shared Avenick shell, search, brand identity and quote entry point. Introduce a compact headline, short guidance, and category search/navigation rather than a second oversized marketing hero.
2. Root department cards show a meaningful category icon, name, concise child-name preview and an explicit browse affordance. Use existing verified category artwork when present; use deliberate icons otherwise. Do not fabricate product photographs.
3. Selecting a root goes to its existing /categories/[slug] page. Upgrade immediate-child chips into legible visual drill-down cards. Display only the next level, with a full ancestor breadcrumb. Allow viewing products at the current level without requiring a leaf selection.
4. At a leaf, show the existing product grid and filters/complete-results link. The hierarchy is Category > Subcategory > Level 3 > Level 4 > Level 5 > Product; brand, MPN, voltage, size and material remain separate filters/attributes.
5. Desktop: responsive three/four-column department grid, generous whitespace, compact breadcrumb rail. Mobile: one/two-column cards based on label width, wrapping breadcrumb or readable ancestor control, 44px targets, no horizontal overflow. Arabic uses existing locale labels, logical spacing and RTL direction.
6. Preserve existing empty/error behavior; do not present unpublished bid candidates as available products. Unknown subcategories stop at their verified depth rather than inventing generic leaves.

## Visual system

Use the current shared SIJILL/MERIDIAN tokens and BrandLockup. Source currently specifies warm paper, charcoal text, restrained brass, green primary, Inter and existing Arabic faces. This is a layout/navigation update, not a palette redesign. Earlier memory described a different palette preference, but the current source is authoritative for matching this site. Maintain focus visibility, reduced-motion behavior, dark mode, opaque readable menu surfaces and consistent typography.

## Catalog data boundaries

The prepared worksheet contains 355 curated draft candidates; only 67 have proposed five-level assignments. Those are source assertions, not verified stock. The Superdesign preview can use real taxonomy labels as illustrative navigation, with a visible preview label and no inventory counts, live prices, fabricated product photos or delivery promises.

Live category navigation must continue reading the public category service. Importing draft taxonomy alone will not make it visible because empty/unpublished branches are intentionally hidden. The first storefront code update improves navigation for existing published inventory. Curated industrial candidates can enter the existing draft/import review process; public release requires verified identity, current sourcing, suitable images and customer-facing copy. This design does not mass-activate all 355 records.

## Scope of implementation after approval

- /categories landing page and reusable category browsing cards.
- Improved immediate-child browsing on /categories/[slug].
- Visible entry point from existing shop navigation/home category area.
- English and Arabic labels and navigation metadata.
- Appropriate route availability registration and existing regression checks.
- Category metadata/breadcrumb structured data from actual public categories where supported; no unrelated product-page architecture rewrite in this change.

## Verification

Test five-level traversal, return via breadcrumbs, selection at intermediate levels, missing category behavior, unpublished category exclusion, long names, mobile and RTL layout. Run affected tests/typecheck and production build if environment prerequisites permit. Verify actual rendered desktop/mobile preview and link destinations. Distinguish local validation, deployed preview and production release.

## Non-goals

No invented stock, pricing, supplier authorization or technical claims; no disclosure of bid prices/references; no automatic activation of drafts; no overwrite of parallel worktrees; no global redesign of seller/admin portals.

## Additional baseline findings

Compared the running checkout with the supplied workspace: the running branch already adds category canonical URLs, cached breadcrumb structured data, seller-visibility checks, and corrected product-count text. Preserve those changes during implementation; do not recreate or overwrite them from this older workspace snapshot.

## Review

Approve the visual-category direction and resulting Superdesign preview to proceed with storefront implementation. Product publication remains subject to actual catalog readiness, not merely design approval.

Independent builder check: no material design omissions identified; implementation-ready after user approval of the preview and design.

## Concrete preview

Preview: https://p.superdesign.dev/draft/b66dce34-5853-40ba-8c20-04f4e94e01cd

Canvas: https://superdesign.dev/teams/9e7e2460-714d-4838-8b58-0075bfcac277/projects/6f847aa3-72ea-484f-8800-ea4c8df10375

Version 2 preserves the generated visual direction and repairs missing department cards and interactions. Isolated DOM checks passed for seven roots, a five-level battery path, leaf state, six breadcrumb entries including root, back navigation, no-match search and deep-category search. Exact logo-bearing component reference verified after remote refetch. Rendered desktop/mobile browser validation is still pending; no automated browser surface was available in this session.
