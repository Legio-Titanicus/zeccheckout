#!/usr/bin/env bash
# Consistent backup of everything that cannot be rebuilt:
#   postgres.dump        PostgreSQL (pg_dump, custom format)
#   scanner-*.sqlite     wallet scanner state, taken with SQLite's online backup API (never a raw file copy)
#   app_secrets.tar      JWT signing key + database password (the dump is useless without them)
# Usage: scripts/backup.sh [DEST_DIR]      (default ./backups/<timestamp>)
set -euo pipefail
cd "$(dirname "$0")/.."
PROJECT="$(docker compose config --format json | python3 -c 'import sys,json;print(json.load(sys.stdin)["name"])')"
DEST="${1:-backups/$(date -u +%Y%m%dT%H%M%SZ)}"
mkdir -p "$DEST"; chmod 700 "$DEST"
DEST_ABS="$(cd "$DEST" && pwd)"

echo "postgres..."
docker compose exec -T postgres pg_dump -U zeccheckout -d zeccheckout --format=custom > "$DEST/postgres.dump"

echo "wallet scanner state..."
docker run --rm -e HOST_UID="$(id -u)" -e HOST_GID="$(id -g)" -v "${PROJECT}_wallet_scanner_data:/data:ro" -v "$DEST_ABS:/out" --entrypoint sh debian:bookworm-slim -c '
  set -e
  apt-get update -qq >/dev/null && apt-get install -y -qq sqlite3 >/dev/null
  for db in wallet scanner; do   # cache.sqlite (downloaded blocks) is rebuilt automatically
    [ -f /data/$db.sqlite ] || continue
    # .backup uses the online backup API: consistent even while the scanner writes.
    sqlite3 "file:/data/$db.sqlite?mode=ro" ".backup /out/scanner-$db.sqlite"
    [ "$(sqlite3 /out/scanner-$db.sqlite "pragma integrity_check")" = ok ] || { echo "integrity check failed: $db" >&2; exit 1; }
  done
  chown "$HOST_UID:$HOST_GID" /out/scanner-*.sqlite'

echo "secrets..."
docker run --rm -e HOST_UID="$(id -u)" -e HOST_GID="$(id -g)" -v "${PROJECT}_app_secrets:/s:ro" -v "$DEST_ABS:/out" --entrypoint sh debian:bookworm-slim -c \
  'tar -C /s -cf /out/app_secrets.tar . && chown "$HOST_UID:$HOST_GID" /out/app_secrets.tar'

chmod 600 "$DEST"/*
echo "backup written to $DEST"; ls -l "$DEST"
echo "NOTE: it contains secrets and wallet viewing keys. Store it encrypted and off the server."
