# Avenick search and content distribution

Status: implementation and publication assets prepared in PR; production deployment and external publication remain pending. No ranking, traffic or sales increase has been measured. Research checked 5 December 2026.

## Decision and evidence

Use original industrial buying resources, accurate product data, and relevant editorial distribution. Publishing on another platform is useful when its audience benefits. Buying authority-hosted pages primarily to exploit ranking signals is site reputation abuse, not a durable acquisition strategy. Google's policy explicitly distinguishes useful third-party content from manipulative hosting. Do not fabricate reviews, engineering expertise, supplier relationships, stock, certifications or backlinks.

A manufacturer datasheet link is an outbound reference. It is not a backlink to Avenick. Earn inbound references when a supplier, trade publication, customer, or industry body finds the original buying resource useful. Rehosting a manufacturer's PDF is not proof of permission or a backlink strategy; link to the original and preserve document/version provenance.

Live read-only checks: https://avenick.com/, /robots.txt and /sitemap.xml returned HTTP 200. Sitemap contained 432 URLs. Home canonical names avenick.com; robots permits the public site and OAI-SearchBot while excluding private areas. These checks do not prove indexing, rankings, Search Console ownership, rich-result eligibility, or crawler rendering of all products. No Google/Bing verification meta tag was observed on the home page; DNS or file verification may exist and was not checked.

## Implemented in the working branch

- Three original, server-rendered English/Arabic sourcing guides, practical checklists, visible references and contextual RFQ/category links.
- Guide index, footer navigation, sitemap entries, Article and breadcrumb JSON-LD, canonical URLs and English RSS excerpt feed.
- Anonymous access narrowly scoped to customer /guides; other portals and private routes remain protected.
- Public category and guide links in the existing optional AI discovery file. This file is not a Google ranking signal.
- Paginated listings retain category/brand identity and page number in canonical URLs. Tracking/presentation parameters are omitted; arbitrary internal searches stay noindex.
- More conservative Product/Offer eligibility: unsupported variants, unknown inventory, invalid prices and mismatched quantity tiers no longer imply an offer.

## Keyword-to-page map

Intent hypotheses, not measured volume or ranking estimates. Validate using Search Console and a keyword provider once connected.

| Page | Buyer query focus | Next action |
|---|---|---|
| /guides/industrial-rfq-checklist | industrial RFQ checklist; طلب عرض سعر صناعي | Prepare requirement; request quote |
| /guides/verify-part-number-datasheet | verify manufacturer part number; التحقق من رقم القطعة | Check exact identity/document; find category |
| /guides/compare-industrial-supplier-quotes | compare industrial supplier quotes; مقارنة عروض الموردين | Normalize quotations; resolve omissions |
| /categories | industrial product categories | Drill down to real public products |
| Published product pages | exact verified manufacturer + MPN + product type | Direct purchase only if offered; otherwise RFQ |

## Platform execution

| Channel | Concrete action | Current state / prerequisite |
|---|---|---|
| Google Search | Deploy guide pages, confirm production canonicals, inspect representative URLs, submit existing sitemap through verified Search Console | Code prepared; property access and deployment pending |
| Bing / Copilot | Verify Bing property, submit sitemap, inspect crawl status and citation reports where available | Property access pending; no claims of inclusion |
| Google Shopping / Lens | Only real purchasable offers with public price, currency, image, stock and matching landing page enter Merchant Center | Feed deliberately not activated for private bid prices/quote-only products |
| LinkedIn | Publish the three useful native posts in distribution-copy.md from the confirmed Avenick Page; vary topic rather than duplicate posts | Copy ready; Page URL/admin access and live source links pending |
| Medium | Import an already-live owned guide with Medium's import tool; confirm canonical points to original, inspect formatting and links | Source deployment/account access pending |
| YouTube | Record the original quote-comparison walkthrough, use accurate title/description/captions and link source guide | Script ready; video creation/channel access pending |
| Supplier/trade websites | Offer the RFQ checklist as an editorial resource; seek manufacturer reseller-directory inclusion only for documented authorized relationships | Qualify actual prospects and draft individually; no outreach sent |
| Google Business Profile / Bing Places | Verify eligibility and actual business location; consistent business details and real services | Business facts/ownership required; do not invent offices |
| AI answer systems | Maintain accessible original HTML, accurate schema and useful citations; measure actual cited URLs/referrals where reported | Guides available after deployment; no special ranking schema or inclusion guarantee |

Do not post links into unrelated Reddit/Quora discussions, manufacture questions, automate endorsements, buy followed links or duplicate near-identical city/brand pages. Use relevant communities only when a real question can be answered fully, disclosure and community rules permit a business contribution, and the link adds useful detail. Paid editorial placements, if later commissioned, must use appropriate sponsored/nofollow treatment and be evaluated for audience value rather than ranking credit.

## Measurement and rollout

1. Before release, record a 28-day baseline from Search Console/Bing and existing analytics: nonbrand impressions/clicks, indexed canonical URLs, guide-to-product visits, RFQ starts/submissions and qualified leads. Current values are unknown.
2. Deploy only when the standing production hold is lifted. Check anonymous HTTP 200, source content, canonical/JSON-LD, unknown-slug 404, RSS and sitemap on the real domain.
3. Publish one useful native piece per topic from confirmed accounts. Use the campaign links in distribution-copy.md; do not publish links while source pages return 404.
4. Review weekly: indexing/exclusions, query-to-page fit, referral traffic and RFQ quality. Compare 28-day windows; annotate launches rather than attributing every change to SEO.
5. Maintain a prospect register: target URL, audience fit, editorial policy, relationship evidence, proposed value, contact permission, contact date, resulting URL, link qualification and referral outcome. No prospect list is claimed complete here.
6. Record actual publication dates and editorial owner once assigned. Do not invent expert biographies or backdate articles to make drafts look established.

## Remaining technical work

- Product core details currently depend on client rendering; a dedicated privacy-reviewed server snapshot would improve non-JavaScript retrieval. This release does not rewrite commerce fetching.
- Locale selection is cookie-based. The new guides preserve that architecture; distinct locale URLs and reciprocal hreflang need a coordinated routing project. Arabic content exists but separate Arabic index coverage is not proven.
- External Rich Results Test / Schema.org validator and Search Console inspection after public deployment remain pending. Unit/browser JSON parsing is not an external validation result.
- Local preview database contents differ from production; do not equate local fixture-style categories with all production inventory.

## Primary sources

- Google spam policies: https://developers.google.com/search/docs/essentials/spam-policies
- Google AI guidance: https://developers.google.com/search/docs/fundamentals/ai-optimization-guide
- Google pagination: https://developers.google.com/search/docs/specialty/ecommerce/pagination-and-incremental-page-loading
- Google Article markup: https://developers.google.com/search/docs/appearance/structured-data/article (no required properties; use applicable recommended properties, without fabricated dates/authors)
- Google merchant listing requirements: https://developers.google.com/search/docs/appearance/structured-data/merchant-listing
- Medium canonical/import: https://help.medium.com/hc/en-us/articles/214550207-Importing-a-post-to-Medium
- LinkedIn article publishing: https://www.linkedin.com/help/linkedin/answer/a521657
- YouTube search: https://support.google.com/youtube/answer/16090438
- IndexNow protocol: https://www.indexnow.org/documentation (submission receipt is not indexing; not activated during production hold)

## Installed skills

Installed seo-audit, ai-seo, schema, link-building and content-strategy under ~/.codex/skills from coreyhaines31/marketingskills, pinned commit 7f27586ad939437a79600c5643278073cdbc089d. Existing directories were not overwritten. Skills are procedural guidance, not live performance data; current official platform documentation takes precedence over stale/generalized advice. In particular, Google's current Article guidance says no required properties, unlike the skill's simplified table.

## Verification evidence

- Complete customer suite: 152 files passed, 2 skipped; 1,218 tests passed, 11 skipped. Final canonical test rerun: 20 passed.
- Middleware regression suite: 44 passed, including customer guide access and seller/private-prefix isolation.
- Production build, TypeScript, scoped ESLint, frontend route contracts and whitespace checks passed. Build notes an outdated Browserslist data snapshot; no dependency refresh performed in this change.
- Built-server requests: guide index and all three guides returned 200, each with one H1 and matching canonical; unknown guide returned 404. Full article/checklist content is present in initial HTML. RSS returned 200 and parsed as three items.
- Rendered 375px Arabic guide: RTL, localized heading and JSON-LD, document width 375px, no horizontal overflow. Screenshot saved in output/category-discovery-qa/guide-mobile-ar.png.
- Independent source review found no material issues. No production deployment, external publication, indexing acceptance or ranking improvement is claimed.
- Desktop English guide: 1440px document/viewport, correct localized title and one H1. Local HTTP preview logs HTTPS failures when Next prefetches protected account/RFQ links and their login redirects; the preview listener has no TLS. Guide navigation/content succeeded, but authenticated RFQ completion was not browser-certified in this local run. Production HTTPS journey verification remains required.
