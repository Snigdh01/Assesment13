#!/usr/bin/env bash
# Logical backup of PostgreSQL + uploaded files. Run from cron (daily) and ship the archive off-host.
# Usage: DATABASE_URL=postgres://... STORAGE_DIR=./storage BACKUP_DIR=./backups ./infra/backup.sh
set -euo pipefail
: "${DATABASE_URL:?}"; BACKUP_DIR="${BACKUP_DIR:-./backups}"; STAMP=$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p "$BACKUP_DIR"
pg_dump --format=custom --no-owner "$DATABASE_URL" > "$BACKUP_DIR/db-$STAMP.dump"
[ -d "${STORAGE_DIR:-}" ] && tar -C "$STORAGE_DIR" -czf "$BACKUP_DIR/files-$STAMP.tgz" . || true
sha256sum "$BACKUP_DIR"/*-"$STAMP".* > "$BACKUP_DIR/SHA256SUMS-$STAMP"
# retention: keep 14 days locally
find "$BACKUP_DIR" -type f -mtime +14 -delete
echo "backup complete: $BACKUP_DIR/db-$STAMP.dump"
