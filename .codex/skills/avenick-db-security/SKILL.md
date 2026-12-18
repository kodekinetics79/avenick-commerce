---
name: avenick-db-security
description: "Review and harden Avenick PostgreSQL and Prisma data security across seller and company isolation, object-level authorization, least privilege, PII and bank-detail encryption, audit evidence, migration drift, backup and restore, and background workers. Use for database security reviews, tenant-boundary defects, sensitive-field design, credential exposure, or data-access hardening. Pair with avenick-db-architecture for schema and query design."
---

# Avenick Database Security

Protect a shared-schema marketplace where seller, company, buyer, admin, and worker principals cross the same database. Authorization belongs at the last trusted server decision point and must be proved inside the write transaction.

## Establish the boundary

For every sensitive read or write, identify the caller, route/action, server service, resolved seller or company membership, target record, expected capability, and concrete unauthorized outcome. Never infer tenant identity from a URL id, request body, or UI state.

Require a scoped query and a transaction-time actor check. A page-level permission is not enough for a mutation. Cross-tenant denial must be tested with two dummy organizations.

## Sensitive data

Read `references/data-protection.md` before changing identity, bank, invoice, integration, audit, or document fields. Store secrets only as encrypted or hashed values appropriate to use, never in logs, audit snapshots, error messages, client bundles, or test fixtures. Preserve versioned encryption envelopes and a controlled migration path for legacy plaintext.

## Database roles

The application role must have only required runtime privileges. Migrations use a separate direct connection; pooled application connections never receive schema-owner rights. Restrict the public schema, database creation, and cross-database access. Backups, analytics, workers, and emergency operators each need an explicit role and audit story.

## Row-level security

Do not partially enable RLS on a pooled Prisma app. If RLS is proposed, first define a transaction-local session context for every app, worker, migration, and admin path; test default-deny behavior, plan/admin bypass, pooling, and connection reuse. Use an ADR and complete integration tests before adopting it.

## Migrations and evidence

Missing migrations can expose pages to runtime failure, while unsafe migrations can lock or corrupt live data. Verify `_prisma_migrations`, manifest state, least-privilege migration credentials, and recovery steps. Keep append-only audit evidence immutable enough to support commercial decisions.

## Audit output

Report confirmed boundary violations with severity and evidence separately from hardening items. For each finding, name the invariant, concrete affected principal, smallest effective fix, and regression test. State when production-only controls or provider settings remain unverified; do not turn a missing best practice into a confirmed vulnerability.
