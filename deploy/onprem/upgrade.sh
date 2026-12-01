#!/usr/bin/env bash
set -euo pipefail

# Justxsystems On-Premise ERP Safe Upgrade Script
# Usage:
#   cd deploy/onprem
#   ./upgrade.sh           # pull pre-built images from registry
#   ./upgrade.sh --build   # rebuild images locally from source

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if [[ ! -f .env ]]; then
  echo "[error] .env not found in $SCRIPT_DIR. Copy .env.onprem.example to .env first." >&2
  exit 1
fi

set -a
# shellcheck disable=SC1091
source .env
set +a

BACKUP_DIR="${SCRIPT_DIR}/backups"
mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_FILE="${BACKUP_DIR}/${DB_NAME:-justx_onprem}-${STAMP}.sql.gz"

echo "[1/4] Taking MySQL pre-upgrade backup -> ${BACKUP_FILE}"
docker compose exec -T mysql \
  mysqldump -u"${DB_USER:-justx_erp}" -p"${DB_PASSWORD}" \
  --single-transaction --routines --triggers "${DB_NAME:-justx_onprem}" \
  | gzip -c > "${BACKUP_FILE}"

if [[ ! -s "${BACKUP_FILE}" ]]; then
  echo "[error] Backup file is empty; aborting upgrade before making changes." >&2
  exit 1
fi
echo "[ok] Backup saved ($(du -h "${BACKUP_FILE}" | cut -f1))"

if [[ "${1:-}" == "--build" ]]; then
  echo "[2/4] Rebuilding On-Premise API & Web images (APP_PRODUCT=${APP_PRODUCT:-ims})..."
  docker compose build api web
else
  echo "[2/4] Pulling latest On-Premise container images..."
  docker compose pull api web
fi

echo "[3/4] Restarting API (runs idempotent on-prem DB migrations automatically) & Web..."
docker compose up -d --remove-orphans api web

echo "[4/4] Waiting for API health check..."
for i in $(seq 1 30); do
  if docker compose exec -T api wget -qO- http://127.0.0.1:4000/api/health 2>/dev/null | grep -q '"ok":true'; then
    echo "[ok] Upgrade completed cleanly! Health check passed."
    exit 0
  fi
  sleep 2
done

echo "[error] API failed health check within 60s. Inspect logs with: docker compose logs -f api" >&2
echo "[rollback] To restore DB backup:" >&2
echo "  gunzip -c ${BACKUP_FILE} | docker compose exec -T mysql mysql -u${DB_USER:-justx_erp} -p<DB_PASSWORD> ${DB_NAME:-justx_onprem}" >&2
exit 1
