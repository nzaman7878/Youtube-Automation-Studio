import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { config } from '../config.js';
import { TokenEncryptionService } from '../services/token-encryption.service.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../');

describe('Phase 103: Automated Security Review & Hardening Verification', () => {
  it('enforces .gitignore secret hygiene and zero leaked live API keys in tracked env/config files', () => {
    const gitignore = fs.readFileSync(path.join(REPO_ROOT, '.gitignore'), 'utf8');
    expect(gitignore).toContain('.env');

    const envExamplePath = path.join(REPO_ROOT, '.env.example');
    if (fs.existsSync(envExamplePath)) {
      const envExample = fs.readFileSync(envExamplePath, 'utf8');
      expect(envExample).not.toMatch(/AIza[0-9A-Za-z\-_]{35}/);
      expect(envExample).not.toMatch(/sk-ant-api[0-9A-Za-z\-_]{20,}/);
      expect(envExample).not.toMatch(/-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/);
    }
  });

  it('enforces AES-256-GCM authenticated encryption tamper detection', () => {
    const cryptoSvc = new TokenEncryptionService(config.TOKEN_ENCRYPTION_KEY_HEX);
    const enc1 = cryptoSvc.encrypt('ya29.sensitive-oauth-token');
    const enc2 = cryptoSvc.encrypt('ya29.sensitive-oauth-token');

    expect(enc1.iv).not.toBe(enc2.iv);
    expect(enc1.ciphertext).not.toBe(enc2.ciphertext);
    expect(cryptoSvc.decrypt(enc1)).toBe('ya29.sensitive-oauth-token');

    // Flipping tag byte must throw authentication error
    const flippedByte = enc1.tag.endsWith('00') ? 'ff' : '00';
    const tampered = { ...enc1, tag: `${enc1.tag.slice(0, -2)}${flippedByte}` };
    expect(() => cryptoSvc.decrypt(tampered)).toThrow();
  });

  it('enforces HTTP security headers, removes x-powered-by, blocks disallowed CORS, and enforces CSRF', async () => {
    const app = createApp({ allowedOrigins: ['https://studio.allowed.example'] });

    const healthRes = await request(app)
      .get('/api/v1/health')
      .set('Origin', 'https://evil.attacker.example');

    expect(healthRes.headers['x-powered-by']).toBeUndefined();
    expect(healthRes.headers['x-content-type-options']).toBe('nosniff');
    expect(healthRes.headers['access-control-allow-origin']).toBeUndefined();

    const csrfRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', ['yt_refresh_token=fake', 'yt_csrf_token=tokA'])
      .set('x-csrf-token', 'tokB');
    expect(csrfRes.status).toBe(403);
  });

  it('confirms Docker n8n RCE/filesystem isolation and non-privileged execution', () => {
    const compose = fs.readFileSync(
      path.join(REPO_ROOT, 'docker-compose.yml'),
      'utf8',
    );
    expect(compose).toContain('no-new-privileges:true');
    expect(compose).toContain('n8n-nodes-base.executeCommand');
    expect(compose).toContain('n8n-nodes-base.readWriteFile');
    expect(compose).toContain('n8n-nodes-base.localFileTrigger');
    expect(compose).toContain('N8N_ENCRYPTION_KEY');
  });
});
