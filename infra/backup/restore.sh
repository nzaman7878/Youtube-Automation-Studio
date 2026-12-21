#!/usr/bin/env bash
set -euo pipefail

# YT Automation Studio — Disaster Recovery Restore Script
# Verifies SHA256SUMS before restoring MongoDB, Redis, and n8n state.

BACKUP_DIR="${1:-}"
CONFIRM_FLAG="${2:-}"
MONGO_CONTAINER="${MONGO_CONTAINER:-yt-studio-mongo-prod}"
REDIS_CONTAINER="${REDIS_CONTAINER:-yt-studio-redis-prod}"
N8N_CONTAINER="${N8N_CONTAINER:-yt-studio-n8n-prod}"

if [[ -z "${BACKUP_DIR}" || ! -d "${BACKUP_DIR}" ]]; then
  echo "Usage: $0 <backup_dir> --confirm-restore" >&2
  exit 1
fi

if [[ "${CONFIRM_FLAG}" != "--confirm-restore" ]]; then
  echo "ABORT: Pass --confirm-restore as the 2nd argument to overwrite live volumes." >&2
  exit 1
fi

echo "[1/4] Verifying SHA256SUMS integrity..."
(
  cd "${BACKUP_DIR}"
  sha256sum -c SHA256SUMS
)

echo "[2/4] Restoring MongoDB archive (--oplogReplay --gzip --drop)..."
docker cp "${BACKUP_DIR}/mongo.archive.gz" "${MONGO_CONTAINER}:/tmp/mongo.archive.gz"
docker exec "${MONGO_CONTAINER}" mongorestore --oplogReplay --gzip --drop --archive=/tmp/mongo.archive.gz
docker exec "${MONGO_CONTAINER}" rm -f /tmp/mongo.archive.gz

echo "[3/4] Restoring Redis persistence archive..."
docker cp "${BACKUP_DIR}/redis-data.tar.gz" "${REDIS_CONTAINER}:/tmp/redis-data.tar.gz"
docker exec "${REDIS_CONTAINER}" sh -c "tar -xzf /tmp/redis-data.tar.gz -C /tmp && cp -a /tmp/redis-data/. /data/ && rm -rf /tmp/redis-data /tmp/redis-data.tar.gz"

echo "[4/4] Restoring n8n state archive..."
docker cp "${BACKUP_DIR}/n8n-data.tar.gz" "${N8N_CONTAINER}:/tmp/n8n-data.tar.gz"
docker exec "${N8N_CONTAINER}" tar -xzf /tmp/n8n-data.tar.gz -C /home/node
docker exec "${N8N_CONTAINER}" rm -f /tmp/n8n-data.tar.gz

echo "Restore complete. Restart worker/api/n8n services and verify /api/v1/health/ready."
