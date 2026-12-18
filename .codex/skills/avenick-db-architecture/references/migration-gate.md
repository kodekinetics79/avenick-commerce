# Avenick migration gate

## Release sequence

1. Add an immutable migration generated from the reviewed schema.
2. Regenerate `packages/database/src/generated/migration-manifest.ts`.
3. Apply migrations to a disposable PostgreSQL database.
4. Run schema generation, migration-manifest tests, and relevant integration and concurrency suites.
5. Use expand-contract for renames, type changes, and destructive changes.
6. Deploy code only after the migration is compatible with both old and new application versions.
7. Verify `/api/ready` reports migration state, then inspect the affected portal query.

## Locking checklist

- New foreign keys and indexes have reviewed lock impact.
- Large indexes use a tool-supported concurrent strategy when possible.
- Constraint validation is separated from initial table locks on large tables.
- Backfills use bounded committed batches and keyset ranges.
- `lock_timeout`, transaction timeout, and retry behavior are explicit.
- JSON is reserved for provider payloads, immutable evidence, and versioned snapshots.
- A rollback is a new forward migration, not an edited historical file.

## Required evidence

Record the target database type (local disposable or deployed), migration count/state, command output, affected table sizes where available, query plan for new access paths, and exact tests. A shared managed database is not a test database merely because it is reachable.
