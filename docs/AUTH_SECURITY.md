# Authentication, Cryptography & Security Architecture

**Document Version:** 1.0.0  
**Related Documents:** [ARCHITECTURE.md](ARCHITECTURE.md) · [DATABASE.md](DATABASE.md) · [API.md](API.md)

---

## 1. Non-Negotiable Security Guarantees

1. **OAuth Token Vault (AES-256-GCM):** Every Google OAuth access and refresh token is encrypted at rest using AES-256-GCM before persisting to MongoDB.
2. **Zero Secret Logging:** Pino's redaction configuration (`apps/api/src/logger/index.ts`) strips `authorization`, `cookie`, `x-api-key`, `password`, `token`, `secret`, `refreshToken`, `accessToken`, and `apiKey` from all logs.
3. **Server-Side RBAC:** Client UI checks are purely cosmetic; every API endpoint enforces workspace membership and role permissions on the backend.
4. **YouTube Policy Compliance:** No artificial engagement automation; comment replies remain in `PENDING_APPROVAL` until explicitly approved by a human moderator.

---

## 2. Authentication & Session Lifecycle

- **Password Storage:** Passwords validated (`min 8 chars`, `max 128 chars`) and hashed with strong adaptive hashing (Argon2id / bcrypt).
- **Access Tokens:** Short-lived stateless JWTs (`JWT_ACCESS_EXPIRES_IN=15m`) signed with `JWT_ACCESS_SECRET` (validated minimum 32 characters in `@yt-studio/shared`).
- **Rotating Refresh Tokens:** Long-lived refresh tokens (`JWT_REFRESH_EXPIRES_IN=7d`) signed with `JWT_REFRESH_SECRET` and delivered in `httpOnly`, `Secure` (production), `SameSite=Strict` cookies scoped to `/api/v1/auth`. Each refresh invalidates the previous token family to detect replay theft.

---

## 3. AES-256-GCM Token Encryption Vault

Google OAuth credentials are stored using `EncryptedTokenSchema` (`packages/shared/src/schemas/channel.schema.ts`):
- **Master Key:** `TOKEN_ENCRYPTION_KEY_HEX` strictly validated by `EnvSchema` to be exactly **64 hexadecimal characters (256 bits)**.
- **Per-Secret Nonce:** Each encryption call generates a cryptographically random initialization vector (`iv`) via `crypto.randomBytes`.
- **Authenticated Integrity:** Stores `{ iv, ciphertext, tag, encryptedAt }` so tampering with stored ciphertext fails decryption immediately.

---

## 4. Multi-Tenant RBAC Matrix

| Capability | `OWNER` | `ADMIN` | `EDITOR` | `VIEWER` |
| :--- | :---: | :---: | :---: | :---: |
| Billing, Subscription Tier & Workspace Deletion | ✅ | ❌ | ❌ | ❌ |
| Invite / Remove Members & Assign Roles | ✅ | ✅ | ❌ | ❌ |
| Connect / Revoke YouTube Channels (OAuth) | ✅ | ✅ | ❌ | ❌ |
| Configure n8n Workflows & Webhooks | ✅ | ✅ | ❌ | ❌ |
| Draft Scripts, Edit Metadata, Upload & Schedule | ✅ | ✅ | ✅ | ❌ |
| Approve / Reject AI Comment Replies | ✅ | ✅ | ✅ | ❌ |
| View Dashboards, Analytics & Audit Logs | ✅ | ✅ | ✅ | ✅ |

---

## 5. HTTP Hardening, Rate Limiting & Audit Logs

- **Headers (`helmet`):** Sets `X-Content-Type-Options: nosniff`, strict `X-Frame-Options`, HSTS in production, and disables `X-Powered-By`.
- **CORS:** Restricted strictly to configured `CORS_ORIGIN` with `credentials: true`.
- **Rate Limiting:** Redis-backed sliding window limiters protect auth endpoints (`/login`, `/register`, `/forgot-password`) against credential stuffing and brute-force attacks.
- **Immutable Audit Trail (`AuditLogEntrySchema`):** Records `CREATE`, `UPDATE`, `DELETE`, `CONNECT`, `DISCONNECT`, `PUBLISH`, `APPROVE`, `REJECT`, `LOGIN`, `LOGOUT`, and `CIRCUIT_BREAKER_TRIGGERED` events with actor ID, IP address, user agent, and state diffs.
