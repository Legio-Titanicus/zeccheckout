#!/usr/bin/env bash
# Proves that a backup is restorable WITHOUT touching the live stack: restores postgres.dump into a throwaway
# PostgreSQL container, checks SQLite integrity, and prints row counts.  Usage: scripts/restore-check.sh BACKUP_DIR
set -euo pipefail
B="${1:?usage: $0 BACKUP_DIR}"; B="$(cd "$B" && pwd)"
NAME="zc-restore-check-$$"
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT
docker run -d --name "$NAME" -e POSTGRES_PASSWORD=check postgres:17 >/dev/null
for i in $(seq 1 40); do docker exec "$NAME" pg_isready -U postgres >/dev/null 2>&1 && break; sleep 1; done
docker exec "$NAME" psql -U postgres -qc "create role zeccheckout login superuser" -c "create database zeccheckout owner zeccheckout"
docker exec -i "$NAME" pg_restore -U zeccheckout -d zeccheckout --no-owner < "$B/postgres.dump"
for t in users merchants products invoices payments wallet_connections; do
  printf '%-20s' "$t"; docker exec "$NAME" psql -U zeccheckout -d zeccheckout -tAc "select count(*) from $t"
done
docker run --rm -v "$B:/b:ro" --entrypoint sh debian:bookworm-slim -c '
  set -e
  apt-get update -qq >/dev/null && apt-get install -y -qq sqlite3 >/dev/null
  for f in /b/scanner-*.sqlite; do
    cp "$f" /tmp/check.sqlite   # a WAL-mode copy cannot be opened on a read-only mount
    r="$(sqlite3 /tmp/check.sqlite "pragma integrity_check")"
    printf "%-34s%s\n" "$(basename $f)" "$r"
    [ "$r" = ok ] || { echo "SQLite integrity check FAILED for $f" >&2; exit 1; }
  done'
tar -tf "$B/app_secrets.tar" | sed 's/^/secret file: /'
echo "restore check OK"
