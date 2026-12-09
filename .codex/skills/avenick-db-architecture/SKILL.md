---
name: avenick-db-architecture
description: Design, review, and evolve Avenick's PostgreSQL and Prisma data architecture for correctness, tenant isolation, query efficiency, safe migrations, and cross-portal consistency. Use for schema design, indexing, query plans, transaction boundaries, data lifecycle, migration strategy, or seller/storefront/admin data-flow reviews. For secret storage, authorization bypasses, or threat modeling, pair with avenick-db-security.
---

# Avenick Database Architecture

Optimize the commercial system of record. A schema is “lean” when every fact has one owner, every money or inventory movement is auditable, and every read has a measured access path.

## Start with the contract

Read `docs/architecture/DATABASE_ARCHITECTURE.md`, `packages/database/prisma/schema.prisma`, `packages/database/src/index.ts`, and only the services and callers involved in the request. Identify the authoritative writer, every reader, tenant scope, lifecycle state, retention rule, and whether the row is mutable state, an immutable snapshot, or an event.

Preserve the existing Prisma/PostgreSQL stack. Do not introduce a second ORM, a new database, table-per-tenant, or speculative denormalization without measured evidence and an ADR.

## Make the change reviewable

For each proposed table or column, state:

- owning domain and service;
- source of truth and all writers;
- seller, company, or platform scope;
- uniqueness, foreign-key, nullability, and state-transition invariants;
- expected read/write volume, filters, ordering, and required index;
- retention/deletion behavior;
- migration, backfill, rollback, and compatibility plan.

Prefer extending an aggregate when ownership and lifecycle match. Split when cardinality, permissions, lifecycle, or audit needs differ.

## Design reads before indexes

Derive indexes from actual predicates and sorts. Put equality predicates before range predicates, add relation-leading indexes for foreign-key lookups, and use partial or expression indexes only when their query is known. Verify with `EXPLAIN (ANALYZE, BUFFERS)` on production-shaped data; do not tune from table size alone.

Use deterministic cursor pagination for large or operational ledgers. Keep page limits bounded. Cache only disposable read models; PostgreSQL remains authoritative for checkout, reservation, approval, fulfilment, and finance.

## Protect transactions

Keep transactions short and inside one commercial decision. Re-read the actor, membership, and status inside the transaction that writes. Lock rows in a stable order. Use advisory locks for a named shared invariant only when row locks cannot express it. Never make network calls inside the transaction; use the outbox.

## Migrate safely

Read `references/migration-gate.md` before changing schema, indexes, constraints, or large data. Use forward-only migrations in deployed environments; expand, dual-write, backfill in bounded batches, validate, switch reads, retain rollback, then contract. Do not edit applied migrations. Regenerate the migration manifest after adding a migration. Treat migration drift as an operational defect, not a green deployment.

## Scale with evidence

Measure before adding replicas, partitioning, materialized views, or aggregate tables. Raw high-volume event streams require an owner, retention policy, partitioning plan, and ADR. Financial and inventory truth must remain transactionally consistent even while read replicas lag.

## Validation

Run the narrowest applicable set: Prisma validate/generate, migration manifest tests, unit tests, disposable-PostgreSQL integration tests, query-plan inspection, then app typecheck/build. Never run write-oriented integration tests against shared or production data. Report local, disposable-database, CI, and deployed evidence separately.
