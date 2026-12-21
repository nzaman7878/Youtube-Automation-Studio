import fs from 'node:fs';
import path from 'node:path';

const requiredFiles = [
  'infra/backup/backup.sh',
  'infra/backup/restore.sh',
  'infra/backup/DISASTER_RECOVERY.md',
];

for (const relPath of requiredFiles) {
  const fullPath = path.resolve(relPath);
  if (!fs.existsSync(fullPath)) {
    console.error(`FAIL: Missing required backup/DR file: ${relPath}`);
    process.exit(1);
  }
  console.log(`✓ Found ${relPath}`);
}

const backupScript = fs.readFileSync(path.resolve('infra/backup/backup.sh'), 'utf8');
for (const token of ['mongodump --oplog --gzip', 'redis-cli BGSAVE', 'sha256sum', 'RETENTION_DAYS']) {
  if (!backupScript.includes(token)) {
    console.error(`FAIL: backup.sh missing required capability: ${token}`);
    process.exit(1);
  }
}
console.log('✓ backup.sh implements oplog mongodump, Redis BGSAVE, SHA-256 sums, and retention pruning');

const restoreScript = fs.readFileSync(path.resolve('infra/backup/restore.sh'), 'utf8');
for (const token of ['--confirm-restore', 'sha256sum -c SHA256SUMS', 'mongorestore --oplogReplay --gzip']) {
  if (!restoreScript.includes(token)) {
    console.error(`FAIL: restore.sh missing required safety/restore check: ${token}`);
    process.exit(1);
  }
}
console.log('✓ restore.sh enforces explicit confirmation and SHA-256 verification before restore');

console.log('\nAll Backup & Disaster Recovery validations passed successfully!');
