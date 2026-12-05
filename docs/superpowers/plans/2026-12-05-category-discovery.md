# Category Discovery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Implement approved visual category browsing, richer sourcing content and Three.js decoration.
**Architecture:** Server route reads only the existing public category tree. A shared client explorer provides descendant search while ordinary links preserve crawlable navigation. Reuse the existing lazy ThreeBrandMark with an error boundary; no new 3D library or bid-data publication.
**Tech Stack:** Next 15, React 19, TypeScript, next-intl, Tailwind, existing Three.js/R3F, Vitest.
**Spec:** docs/superpowers/specs/2026-12-05-avenick-category-browser-design.md

## Global Constraints
- Preserve current main SEO, seller visibility and navigation improvements.
- No fabricated inventory, images, pricing or activation of the 355 drafts.
- Support English/Arabic, RTL, keyboard, reduced motion and no-WebGL fallback.
- Source current customer tokens, including newer purple/orange overrides; do not restore the older green preview palette.
- User approved implementation and added richer content and Three.js. Execute locally without another approval round.

## Review Focus
- A five-level leaf must remain reachable via crawlable links and search (Task 1 tests).
- Empty/no-match category data must give a useful next action without invented content (Task 1 tests).
- Arabic name fallback and long labels must stay legible (Task 1 tests, Task 3 render check).
- WebGL/lazy loading failure must not take navigation down (Task 2 boundary test).
- Canonical/sitemap/breadcrumb root must agree and private categories remain excluded (Task 2 regression checks).

### Task 1: Searchable category cards
**Files:** Create components/categories/category-discovery.ts, category-explorer.tsx, __tests__/category-discovery.test.ts, __tests__/category-explorer.test.tsx. Modify messages/en.json and ar.json.
**Interfaces:** categoryMatches(nodes: CategoryNode[], query: string, locale: string) returns {node: CategoryNode, ancestors: CategoryNode[]}[]; CategoryExplorer receives nodes and locale.
- [x] Write tests for root-only default, five-level search, Arabic/English matching, no results, input immutability, UI clear and encoded links.
- [x] Run focused Vitest and observe RED.
- [x] Implement pure matching and accessible cards with immediate child previews, visible filter label and reset.
- [x] Run focused Vitest GREEN. Changes retained together for final review.

### Task 2: Landing, drill-down and Three.js
**Files:** Create app/categories/page.tsx and components/categories/category-scene.tsx plus boundary test. Modify category detail, header, homepage category links, message trees, globals.css, SEO sitemap/breadcrumb, availability manifest.
**Interfaces:** CategoryScene wraps existing ThreeBrandMark; landing uses CategoryExplorer; detail reuses it for immediate children.
- [x] Test WebGL component failure fallback; review /categories sitemap inclusion and run existing SEO regressions.
- [x] Add richer responsive hero with existing 3D brand/sourcing illustration, category browser, brand/product links, and RFQ guidance.
- [x] Add breadcrumb return to /categories consistently in HTML/JSON-LD; link landing from shop and home; retain existing product grid and pagination behavior.
- [x] Run focused tests, frontend contracts and customer typecheck.

### Task 3: Verification and delivery
- [x] Run complete customer unit suite, production build, and review scoped diff.
- [x] Start isolated preview on port 13110, verify desktop/mobile/RTL and navigation, record actual evidence and limitations.
- [x] Independent whole-branch review; resolve material findings; record commits and preview URL. Do not imply production deployed.

## Verified outcome
- Customer suite: 151 files passed, 2 skipped; 1196 tests passed, 11 skipped.
- Production build, TypeScript, scoped ESLint, frontend contracts and whitespace checks passed. Build emits existing authentication/Edge Runtime compatibility warnings.
- Desktop and 375px English/Arabic screenshots are in output/category-discovery-qa/. Three.js canvas rendered; both mobile languages had viewport width equal to document scroll width. Category detail retained its filtered listing link for a three-product category.
- Independent reviewer confirmed fixes to wrapping deep breadcrumbs and preserving filter access for small categories.
- Preview: http://localhost:13110/categories. Isolated branch feat/category-discovery, based on fetched origin/main dab15f51. Not deployed or merged.
- Connected data has two historical test-style category roots. The 355 curated bid products and proposed taxonomy remain private drafts; no catalog imports or database writes were performed. Five-level traversal was verified with unit fixtures.
