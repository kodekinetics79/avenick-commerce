# Seller module audit and remediation design

Date: 2026-12-26

## Intent

Determine whether the Seller portal's implemented capabilities work coherently from authentication through persistence and cross-portal handoff, then fix every material defect found. The result is a reviewed Seller branch with a module ledger, regression evidence, and an explicit list of residual limitations. A green release is not evidence by itself that every Seller module has been audited.

## Scope

Audit these Seller modules, each as a testable slice: access and account state; catalog and listing review; CSV import; inventory; listing health; orders; shipments; returns; quotes and RFQs; messaging and support; documents and product compliance; settings and payout identity; finance surfaces; dashboard, analytics, performance, and reports; onboarding and registration; navigation, accessibility, and recovery. Cross-module persistence, authorization, tenancy, audit, and release declarations are checked wherever a slice reaches them.

## Non-goals

- Enable RLS in a shared-schema application without a transaction-local context design.
- Activate external payout, carrier, messaging, or document-clearance integrations that are not implemented.
- Mutate production customer or Seller data for certification.
- Rewrite the portal merely because a file is large.

## Approaches considered

1. **Module census followed by targeted remediation (selected).** Build a complete route/action/service/test matrix, execute existing tests, audit each module in dependency order, add a reproducing test before each fix, then run whole-branch review and PostgreSQL/browser verification. This preserves working behavior while producing evidence for every module.
2. **Security-only review.** Faster and useful for tenancy and permissions, but misses workflow truth, data correctness, recovery, and cross-portal handoffs.
3. **Whole-portal rewrite.** Could reduce large files, but discards tested behavior and creates a larger release risk unrelated to the user's request.

Ponytail review is an auxiliary pass inside approach 1: identify unnecessary complexity in changed code and adjacent Seller surfaces, but route correctness and security findings to the normal audit.

## Acceptance criteria

- Every Seller route, server action, API route, and Seller-scoped persistence service appears in a coverage matrix with an audit disposition.
- Existing unit tests, typecheck, lint, frontend contracts, production build, and relevant PostgreSQL tests are run at the start or end as applicable. Skips are named and their required environment is recorded.
- Each confirmed material defect has a regression or integration test that fails before the fix and passes afterward.
- Cross-seller, cross-user, stale-session, capability-revocation, idempotency, and state-transition boundaries are checked for mutating modules.
- The completed candidate is reviewed as a whole branch; Material findings are fixed in one verified pass.
- Production is not called certified from local evidence. Deployment remains a separate release action.

## Constraints

- Work in `fix/seller-module-audit-20261226`, based on `25d61a48e329cba6dc619dd19167486f5c7c36fa`.
- PostgreSQL is authoritative wherever a database test can run; mocks may isolate an action but cannot establish persistence correctness.
- Preserve existing tested behavior and current unrelated worktree changes.
- Every completed module records evidence and residual uncertainty in a durable ledger.
