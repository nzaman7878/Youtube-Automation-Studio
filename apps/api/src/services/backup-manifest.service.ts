import crypto from 'node:crypto';

export interface BackupArtifactChecksum {
  fileName: string;
  sha256: string;
  sizeBytes: number;
}

export interface BackupManifest {
  version: '1.0';
  createdAt: string;
  retentionDays: number;
  artifacts: BackupArtifactChecksum[];
}

export interface BackupVerificationResult {
  valid: boolean;
  missingArtifacts: string[];
  mismatchedArtifacts: string[];
}

export function computeSha256Hex(bufferOrText: Buffer | string): string {
  return crypto.createHash('sha256').update(bufferOrText).digest('hex');
}

export function createBackupManifest(
  artifacts: BackupArtifactChecksum[],
  retentionDays = 14,
): BackupManifest {
  return {
    version: '1.0',
    createdAt: new Date().toISOString(),
    retentionDays,
    artifacts,
  };
}

export function verifyBackupManifest(
  manifest: BackupManifest,
  actualChecksums: Record<string, string | undefined>,
): BackupVerificationResult {
  const missingArtifacts: string[] = [];
  const mismatchedArtifacts: string[] = [];

  for (const artifact of manifest.artifacts) {
    const actual = actualChecksums[artifact.fileName];
    if (!actual) {
      missingArtifacts.push(artifact.fileName);
    } else if (actual.toLowerCase() !== artifact.sha256.toLowerCase()) {
      mismatchedArtifacts.push(artifact.fileName);
    }
  }

  return {
    valid: missingArtifacts.length === 0 && mismatchedArtifacts.length === 0,
    missingArtifacts,
    mismatchedArtifacts,
  };
}
