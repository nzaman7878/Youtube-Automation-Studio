# Backup & Disaster Recovery Runbook

## Recovery Objectives
- **RPO (Recovery Point Objective):** <= 24 hours for full cold snapshots (`backup.sh`), <= 1 second for Redis AOF (`appendfsync everysec`), and continuous MongoDB replica set oplog (`rs0`).
- **RTO (Recovery Time Objective):** <= 30 minutes to provision fresh containers, restore volumes (`restore.sh`), and verify `/api/v1/health/ready`.

## Critical Key Separation Rule
**Never store `TOKEN_ENCRYPTION_KEY_HEX` or `N8N_ENCRYPTION_KEY` inside the database backup archive.**  
OAuth tokens in MongoDB (`channels`) and credentials in n8n are encrypted using those keys. Back up `infra/secrets/*.txt` separately in your cloud KMS / vault.

## Automated Backup Execution
```bash
RETENTION_DAYS=14 BACKUP_ROOT=/var/backups/yt-studio ./infra/backup/backup.sh
```

## Disaster Recovery Drill & Restore
1. Confirm the target host has valid `infra/secrets/*.txt` files matching the backup environment.
2. Verify checksum integrity and restore:
   ```bash
   ./infra/backup/restore.sh /var/backups/yt-studio/20261221-020000 --confirm-restore
   ```
3. Restart stateless compute services and validate readiness:
   ```bash
   docker compose -f docker-compose.prod.yml restart api worker n8n
   curl -fsS http://localhost:4000/api/v1/health/ready
   ```
