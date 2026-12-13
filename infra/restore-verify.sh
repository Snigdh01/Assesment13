#!/usr/bin/env bash
# Restores a dump into a SCRATCH database and compares row counts with the source -> proves the backup is usable.
# Usage: SOURCE_URL=postgres://.../propertysphere ADMIN_URL=postgres://.../postgres ./infra/restore-verify.sh <dump>
set -euo pipefail
DUMP="$1"; : "${SOURCE_URL:?}" "${ADMIN_URL:?}"; SCRATCH="ps_restore_check_$$"
psql "$ADMIN_URL" -qc "CREATE DATABASE $SCRATCH"
trap 'psql "$ADMIN_URL" -qc "DROP DATABASE IF EXISTS $SCRATCH"' EXIT
SCRATCH_URL="${ADMIN_URL%/*}/$SCRATCH"
pg_restore --no-owner -d "$SCRATCH_URL" "$DUMP"
for t in users properties units listings applications leases rent_schedule payments maintenance_requests documents audit_log; do
  a=$(psql "$SOURCE_URL" -Atc "select count(*) from $t"); b=$(psql "$SCRATCH_URL" -Atc "select count(*) from $t")
  printf '%-22s source=%-6s restored=%-6s %s\n' "$t" "$a" "$b" "$([ "$a" = "$b" ] && echo OK || echo MISMATCH)"; [ "$a" = "$b" ] || exit 1
done
echo "RESTORE VERIFIED"
