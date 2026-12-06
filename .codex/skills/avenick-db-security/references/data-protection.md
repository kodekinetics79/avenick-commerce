# Avenick data-protection checklist

## Highest-sensitivity fields

- Password and session credentials: one-way hash or signed token; never reversible storage or logs.
- Seller bank data: versioned authenticated encryption, masked display, no values in audit or errors.
- Seller documents and invoices: private object namespace, server-signed access, no-store response.
- Integration credentials and provider payloads: encrypted at rest, tenant-scoped, redacted in logs.
- Personal and company contact data: scoped reads, retention/deletion path, export authorization.
- Audit records: actor, scope, before/after evidence, correlation id, and immutable decision history.

## Isolation tests

Use dummy Seller A, Seller B, Company A, Company B, buyer, staff, admin, and worker identities. For each in-scope operation prove: own record succeeds, foreign record is denied or not found, revoked membership loses access immediately, and inactive/deleted owner or seller fails closed. Exercise the final database transaction, not just the page guard.

## Security review evidence

For each control record source path, executing role, affected query/service, exact test or fixture, and result. Distinguish source-proven behavior, disposable-database verification, CI, and deployed/provider evidence. Never use production credentials or mutate shared data.
