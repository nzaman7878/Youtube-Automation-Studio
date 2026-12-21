import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  computeSha256Hex,
  createBackupManifest,
  verifyBackupManifest,
} from '../services/backup-manifest.service.js';

describe('Phase 107: Backups & Disaster Recovery Integrity', () => {
  it('computes SHA-256 digests and verifies intact, missing, and corrupted backup manifests', () => {
    const mongoBytes = Buffer.from('mock-mongo-oplog-archive');
    const redisBytes = Buffer.from('mock-redis-rdb-snapshot');

    const mongoHash = computeSha256Hex(mongoBytes);
    const redisHash = computeSha256Hex(redisBytes);

    const manifest = createBackupManifest(
      [
        { fileName: 'mongo.archive.gz', sha256: mongoHash, sizeBytes: mongoBytes.length },
        { fileName: 'redis-data.tar.gz', sha256: redisHash, sizeBytes: redisBytes.length },
      ],
      14,
    );

    expect(manifest.retentionDays).toBe(14);
    expect(
      verifyBackupManifest(manifest, {
        'mongo.archive.gz': mongoHash.toUpperCase(),
        'redis-data.tar.gz': redisHash,
      }),
    ).toEqual({
      valid: true,
      missingArtifacts: [],
      mismatchedArtifacts: [],
    });

    expect(
      verifyBackupManifest(manifest, {
        'mongo.archive.gz': mongoHash,
      }),
    ).toEqual({
      valid: false,
      missingArtifacts: ['redis-data.tar.gz'],
      mismatchedArtifacts: [],
    });

    expect(
      verifyBackupManifest(manifest, {
        'mongo.archive.gz': mongoHash,
        'redis-data.tar.gz': '0'.repeat(64),
      }),
    ).toEqual({
      valid: false,
      missingArtifacts: [],
      mismatchedArtifacts: ['redis-data.tar.gz'],
    });
  });

  it('verifies backup.sh, restore.sh, and DISASTER_RECOVERY.md safety & RPO/RTO requirements', () => {
    const repoRoot = path.resolve(process.cwd(), '../..');
    const backupSh = fs.readFileSync(path.join(repoRoot, 'infra/backup/backup.sh'), 'utf8');
    const restoreSh = fs.readFileSync(path.join(repoRoot, 'infra/backup/restore.sh'), 'utf8');
    const runbook = fs.readFileSync(
      path.join(repoRoot, 'infra/backup/DISASTER_RECOVERY.md'),
      'utf8',
    );

    expect(backupSh).toContain('mongodump --oplog --gzip');
    expect(backupSh).toContain('redis-cli BGSAVE');
    expect(restoreSh).toContain('--confirm-restore');
    expect(restoreSh).toContain('sha256sum -c SHA256SUMS');
    expect(runbook).toContain('TOKEN_ENCRYPTION_KEY_HEX');
    expect(runbook).toContain('RPO');
    expect(runbook).toContain('RTO');
  });
});
