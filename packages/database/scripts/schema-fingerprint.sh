#!/usr/bin/env bash
# Read-only semantic fingerprint for the application-owned public schema.
#
# Usage:
#   DIRECT_URL='postgresql://...' bash scripts/schema-fingerprint.sh
#   bash scripts/schema-fingerprint.sh 'postgresql://...'
set -euo pipefail

TARGET_URL="${1:-${DIRECT_URL:-${DATABASE_URL:-}}}"
if [[ -z "${TARGET_URL}" ]]; then
  echo "[fingerprint] DIRECT_URL, DATABASE_URL, or an explicit URL is required" >&2
  exit 1
fi
if ! command -v psql >/dev/null 2>&1; then
  echo "[fingerprint] psql is required" >&2
  exit 1
fi

OUTPUT="$(mktemp "${TMPDIR:-/tmp}/avenick-schema-fingerprint.XXXXXX")"
trap 'rm -f "${OUTPUT}"' EXIT

psql "${TARGET_URL}" -X -v ON_ERROR_STOP=1 -Atq >"${OUTPUT}" <<'SQL'
BEGIN READ ONLY;
SELECT kind || '|' || identity || '|' || definition
FROM (
  SELECT
    'relation' AS kind,
    n.nspname || '.' || c.relname AS identity,
    c.relkind::text || '|rls=' || c.relrowsecurity::text || '|forcerls=' || c.relforcerowsecurity::text AS definition
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'S')

  UNION ALL

  SELECT
    'column',
    n.nspname || '.' || c.relname || '.' || a.attname,
    format_type(a.atttypid, a.atttypmod)
      || '|notnull=' || a.attnotnull::text
      || '|default=' || COALESCE(pg_get_expr(d.adbin, d.adrelid), '')
  FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p', 'v', 'm')
    AND a.attnum > 0
    AND NOT a.attisdropped

  UNION ALL

  SELECT
    'constraint',
    n.nspname || '.' || c.relname || '.' || con.conname,
    pg_get_constraintdef(con.oid, true)
  FROM pg_constraint con
  JOIN pg_class c ON c.oid = con.conrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'

  UNION ALL

  SELECT
    'index',
    schemaname || '.' || tablename || '.' || indexname,
    indexdef
  FROM pg_indexes
  WHERE schemaname = 'public'

  UNION ALL

  SELECT
    'trigger',
    n.nspname || '.' || c.relname || '.' || t.tgname,
    pg_get_triggerdef(t.oid, true)
  FROM pg_trigger t
  JOIN pg_class c ON c.oid = t.tgrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND NOT t.tgisinternal

  UNION ALL

  SELECT
    'function',
    n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
    pg_get_functiondef(p.oid)
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prokind = 'f'

  UNION ALL

  SELECT
    'enum',
    n.nspname || '.' || t.typname || '.' || e.enumsortorder::text,
    e.enumlabel
  FROM pg_enum e
  JOIN pg_type t ON t.oid = e.enumtypid
  JOIN pg_namespace n ON n.oid = t.typnamespace
  WHERE n.nspname = 'public'

  UNION ALL

  SELECT
    'policy',
    schemaname || '.' || tablename || '.' || policyname,
    COALESCE(cmd, '') || '|' || COALESCE(qual, '') || '|' || COALESCE(with_check, '')
  FROM pg_policies
  WHERE schemaname = 'public'
) fingerprint
ORDER BY kind, identity, definition;
COMMIT;
SQL

HASH="$(shasum -a 256 "${OUTPUT}" | awk '{print $1}')"
LINES="$(wc -l <"${OUTPUT}" | tr -d ' ')"
printf 'schema_lines=%s\nschema_sha256=%s\n' "${LINES}" "${HASH}"
