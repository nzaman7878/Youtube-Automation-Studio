#!/usr/bin/env bash
set -euo pipefail

# YT Automation Studio — Automated Production Backup Script
# Captures consistent MongoDB (--oplog --gzip), Redis snapshot, and n8n state
# with SHA-256 checksums and retention pruning.

BACKUP_ROOT="${BACKUP_ROOT:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
MONGO_CONTAINER="${MONGO_CONTAINER:-yt-studio-mongo-prod}"
REDIS_CONTAINER="${REDIS_CONTAINER:-yt-studio-redis-prod}"
N8N_CONTAINER="${N8N_CONTAINER:-yt-studio-n8n-prod}"
TIMESTAMP="$(date -u +%Y%m%d-%H%M%S)"
TARGET_DIR="${BACKUP_ROOT}/${TIMESTAMP}"

mkdir -p "${TARGET_DIR}"

echo "[1/4] Dumping MongoDB replica set (oplog + gzip)..."
docker exec "${MONGO_CONTAINER}" mongodump --oplog --gzip --archive=/tmp/mongo.archive.gz
docker cp "${MONGO_CONTAINER}:/tmp/mongo.archive.gz" "${TARGET_DIR}/mongo.archive.gz"
docker exec "${MONGO_CONTAINER}" rm -f /tmp/mongo.archive.gz

echo "[2/4] Triggering Redis BGSAVE and archiving persistence files..."
docker exec "${REDIS_CONTAINER}" redis-cli BGSAVE >/dev/null
sleep 2
docker cp "${REDIS_CONTAINER}:/data" "${TARGET_DIR}/redis-data"
tar -czf "${TARGET_DIR}/redis-data.tar.gz" -C "${TARGET_DIR}" redis-data
rm -rf "${TARGET_DIR}/redis-data"

echo "[3/4] Archiving n8n workflow & credential state..."
docker exec "${N8N_CONTAINER}" tar -czf /tmp/n8n-data.tar.gz -C /home/node .n8n
docker cp "${N8N_CONTAINER}:/tmp/n8n-data.tar.gz" "${TARGET_DIR}/n8n-data.tar.gz"
docker exec "${N8N_CONTAINER}" rm -f /tmp/n8n-data.tar.gz

echo "[4/4] Generating SHA256SUMS manifest and pruning backups > ${RETENTION_DAYS} days..."
(
  cd "${TARGET_DIR}"
  sha256sum mongo.archive.gz redis-data.tar.gz n8n-data.tar.gz > SHA256SUMS
)

find "${BACKUP_ROOT}" -mindepth 1 -maxdepth 1 -type d -mtime "+${RETENTION_DAYS}" -exec rm -rf {} +

echo "Backup complete: ${TARGET_DIR}"
