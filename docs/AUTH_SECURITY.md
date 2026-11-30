# Authentication, Cryptography & Security Architecture

**Document Version:** 2.0.0  
**Related Documents:** [ARCHITECTURE.md](ARCHITECTURE.md) · [API.md](API.md) · [DATABASE.md](DATABASE.md) · [SETUP.md](SETUP.md) · [TESTING.md](TESTING.md) · [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md)

---

## 1. Security Overview & Non-Negotiable Guarantees

YT Automation Studio is a multi-tenant backend platform built with strict separation between **client presentation**, **authentication & authorization**, **encrypted external credentials**, and **immutable audit trails**.

Every request passes through layered server-side controls:

1. **AES-256-GCM OAuth Token Vault:** External credentials and Google OAuth access/refresh tokens are encrypted at rest with per-operation 96-bit random IVs, 128-bit GCM tags, and optional Additional Authenticated Data (AAD) tenant binding.
2. **Zero Secret Logging:** Pino log redaction (`apps/api/src/logger/index.ts`) strips `authorization`, `cookie`, `x-api-key`, `password`, `token`, `secret`, `refreshToken`, `accessToken`, `apiKey`, `encryptionKey`, and `TOKEN_ENCRYPTION_KEY_HEX` from structured logs.
3. **Server-Side RBAC & Tenant Isolation:** Client checks are purely informational. Protected endpoints verify JWT identity, resolve workspace membership via `requireWorkspaceMember`, and check workspace role permissions via `requirePermission`.
4. **Immutable Audit Trail:** All audit logs persisted in `audit_logs` are strictly append-only (enforced by Mongoose query pre-hooks) with recursive credential scrubbing prior to write.
5. **YouTube Policy Compliance:** Artificial engagement workflows are prohibited by architecture; AI comment replies and automated actions remain gated behind explicit human approval.

---

## 2. Authentication, Password Hashing & Token Lifecycle

### 2.1 Password Storage & Verification (`apps/api/src/utils/password.ts`)
- Passwords are validated in `@yt-studio/shared` (`RegisterUserSchema` / `ResetPasswordSchema`: minimum 8 characters, maximum 128 characters).
- Hashing uses Node's memory-hard **`scrypt`** KDF with a cryptographically random 16-byte salt (`SALT_BYTES = 16`) and 64-byte derived key (`KEY_LENGTH = 64`), stored as `<hexSalt>:<hexDerivedKey>`.
- Verification uses **`crypto.timingSafeEqual`** on decoded equal-length buffers to mitigate timing side-channel attacks.
- `UserSchema` marks `passwordHash` with `select: false`, and `toJSONPlugin` strips `passwordHash`, `_id`, `__v`, and soft-delete fields from serialized API responses.

### 2.2 Registration, Email Verification & Password Reset (`apps/api/src/services/auth.service.ts`)
- **Public Registration (`POST /api/v1/auth/register`):** Ignores any client-supplied role/status fields, forces default `UserRole.EDITOR` + `UserStatus.PENDING_VERIFICATION`, hashes password with `scrypt`, and issues a 32-byte random hex token stored hashed via SHA-256 (`AuthTokenModel`, `24h` TTL).
- **Email Verification (`POST /api/v1/auth/verify-email`):** Validates single-use token hash, marks the token used, and transitions the account to `emailVerified: true` and `UserStatus.ACTIVE`.
- **Anti-Enumeration Endpoints:** `POST /api/v1/auth/resend-verification` and `POST /api/v1/auth/forgot-password` return identical HTTP `200` acknowledgements regardless of whether an email exists.
- **Password Reset (`POST /api/v1/auth/reset-password`):** Consumes a single-use `1h` reset token, updates `passwordHash`, **revokes every active refresh token family** for the user, and resets brute-force lockout counters for that email.

### 2.3 Access & Rotating Refresh Tokens (`apps/api/src/utils/jwt.ts`)
| Token Type | Transport | Default TTL | Signing Algorithm | Storage & Revocation |
| :--- | :--- | :--- | :--- | :--- |
| **Access Token** | `Authorization: Bearer <jwt>` JSON body | `15m` (`JWT_ACCESS_EXPIRES_IN`) | `HS256` (`JWT_ACCESS_SECRET`, >=32 chars) | Stateless (`type: 'access'`), verified per request via `authenticate` |
| **Refresh Token** | `httpOnly`, `SameSite=Strict`, `Path=/api/v1/auth` cookie (`yt_refresh_token`) | `7d` (`JWT_REFRESH_EXPIRES_IN`) | `HS256` (`JWT_REFRESH_SECRET`, >=32 chars) | Stored SHA-256 hashed (`RefreshTokenModel`) with `familyId` |

- **Token Family Rotation & Replay Detection:** Every `POST /api/v1/auth/refresh` verifies the JWT signature and stored record, marks the presented refresh token rotated (`replacedByTokenHash`), and issues a new pair within the same `familyId`.
- If a previously rotated/revoked refresh token is ever re-submitted, `AuthService.refreshSession` detects the replay attack and **immediately revokes the entire `familyId`**, forcing re-authentication.

---

## 3. Multi-Tenant Workspaces, RBAC & Team Invitations

### 3.1 Workspace-Scoped Membership (`apps/api/src/middlewares/workspace.middleware.ts`)
- Protected workspace routes execute `authenticate` followed by `requireWorkspaceMember` (reads `:workspaceId` param or `x-workspace-id` header).
- Non-members receive HTTP `403 FORBIDDEN`; verified members receive `req.workspaceContext = { workspaceId, role }`.
- `resolveEffectiveRole` (`apps/api/src/middlewares/rbac.middleware.ts`) gives `req.workspaceContext.role` precedence over global user role so permissions are always evaluated against the active tenant.

### 3.2 RBAC Matrix (`packages/shared/src/rbac/permissions.ts`)

| Permission / Capability | `OWNER` | `ADMIN` | `EDITOR` | `VIEWER` |
| :--- | :---: | :---: | :---: | :---: |
| `workspace:billing`, `workspace:delete` | ✅ | ❌ | ❌ | ❌ |
| `workspace:update`, `member:manage`, `channel:connect`, `workflow:manage` | ✅ | ✅ | ❌ | ❌ |
| `video:write`, `video:publish`, `comment:moderate` | ✅ | ✅ | ✅ | ❌ |
| `workspace:read`, `channel:read`, `workflow:read`, `video:read`, `comment:read`, `analytics:read`, `audit:read` | ✅ | ✅ | ✅ | ✅ |

- **Privilege Escalation Guard (`canAssignRole`):** Only an `OWNER` may invite or promote another member to `OWNER` or modify/remove another `OWNER`. The primary `workspace.ownerId` cannot be demoted or removed.

### 3.3 Hashed Team Invitations (`apps/api/src/services/workspace.service.ts`)
- Invitations (`POST /api/v1/workspaces/:workspaceId/invitations`) generate a 32-byte random hex token emailed out-of-band; only its SHA-256 `tokenHash` is stored in MongoDB (`WorkspaceInvitationModel`, excluded from `.toJSON()`, 7-day expiry).
- Acceptance (`POST /api/v1/workspaces/invitations/accept`) verifies token validity, expiration, and exact email match against the authenticated user before adding membership.

---

## 4. Rate Limiting & Brute-Force Protection

### 4.1 Sliding-Window Rate Limiting (`apps/api/src/middlewares/rate-limit.middleware.ts`)
Rate limits use atomic Lua-scripted Redis sorted sets (`RedisRateLimitStore` via `ioredis`) in production with deterministic `InMemoryRateLimitStore` support (`apps/api/src/services/rate-limit-store.ts`):

| Limiter | Scope | Window | Max Requests | Notes |
| :--- | :--- | :--- | :--- | :--- |
| Global API | `/api/v1/*` | `1m` | `120` | Exempts `/api/v1/health`; keys by `userId` or client IP |
| Login | `POST /api/v1/auth/login` | `15m` | `15` | Keys by normalized client IP |
| Sensitive Auth | `/register`, `/verify-email`, `/resend-verification`, `/forgot-password`, `/reset-password` | `15m` | `20` | Protects mail/token endpoints |
| Session Refresh | `POST /api/v1/auth/refresh` | `15m` | `30` | Protects rotation endpoint |

All limited responses emit RFC headers (`RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`) and return HTTP `429 RATE_LIMIT_EXCEEDED` with a `Retry-After` header.

### 4.2 Credential Brute-Force Lockout (`apps/api/src/services/brute-force.service.ts`)
- Tracks failed logins across SHA-256-hashed normalized email (`bf:fail:email:*`) and IP+email pairs (`bf:fail:ip-email:*`).
- **Threshold:** `5` failed login attempts within `15m` triggers a temporary account lockout (`TooManyRequestsError`, HTTP `429 ACCOUNT_LOCKED`, `Retry-After` header) blocking both invalid and valid credential attempts until expiry.
- **Exponential Escalation:** Repeated lockout streaks double the base lockout duration (`15m`, `30m`, `1h`, ...) up to a `24h` ceiling.
- **Recovery:** A valid authentication or completed password reset clears failure counters, streaks, and lockouts.

---

## 5. HTTP Hardening, CORS & Double-Submit CSRF Strategy

### 5.1 Security Headers (`apps/api/src/middlewares/security.middleware.ts`)
- `app.disable('x-powered-by')` removes framework fingerprinting.
- `helmet` applies API-strict directives:
  - `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`
  - `X-Frame-Options: DENY`
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: no-referrer`
  - `Cross-Origin-Opener-Policy: same-origin` & `Cross-Origin-Resource-Policy: same-site`
  - `Strict-Transport-Security` (`max-age=31536000; includeSubDomains; preload`) enabled strictly when `NODE_ENV=production`.
- `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()` disables unused browser APIs.
- All `/api/v1/auth/*` endpoints set `Cache-Control: no-store, no-cache, must-revalidate, proxy-revalidate`, `Pragma: no-cache`, and `Expires: 0`.

### 5.2 Multi-Origin CORS Allowlist
- `parseAllowedOrigins(config.CORS_ORIGIN)` parses comma-separated HTTPS/HTTP origins and strips wildcard `*` entries so credentialed requests (`credentials: true`) never reflect arbitrary origins.
- Allowed headers explicitly cover `Content-Type`, `Authorization`, `X-Request-Id`, `X-Workspace-Id`, and `X-CSRF-Token`; exposed headers include `X-Request-Id`, `RateLimit-*`, and `Retry-After`.
- Unauthorized `Origin` headers are rejected with HTTP `403 CORS_ORIGIN_FORBIDDEN`.

### 5.3 Double-Submit Cookie CSRF Protection (`apps/api/src/middlewares/csrf.middleware.ts`)
- While bearer-token API routes are immune to ambient cookie CSRF, `yt_refresh_token` uses an `httpOnly` cookie scoped to `/api/v1/auth`.
- `GET /api/v1/auth/csrf-token`, `POST /api/v1/auth/login`, and `POST /api/v1/auth/refresh` issue a 32-byte random hex `yt_csrf_token` cookie (`SameSite=Strict`, `httpOnly: false`, `Path=/`) and return `{ csrfToken }` in the JSON body.
- `requireCsrfForCookieSession` enforces timing-safe equality (`crypto.timingSafeEqual`) between the `yt_csrf_token` cookie and `X-CSRF-Token` header whenever a cookie-backed session interacts with `/refresh` or `/logout`, rejecting mismatches with HTTP `403 CSRF_TOKEN_INVALID`.

---

## 6. AES-256-GCM Token Encryption Vault

Implemented in `apps/api/src/services/token-encryption.service.ts` conforming strictly to `EncryptedTokenSchema` (`packages/shared/src/schemas/channel.schema.ts`):

- **Master Key:** Loaded from `config.TOKEN_ENCRYPTION_KEY_HEX` and strictly validated as `64` hexadecimal characters (`256` bits).
- **Per-Operation Nonce & Integrity:** Every `encrypt(plaintext, aad?)` call generates a fresh `12`-byte (`96`-bit) random IV via `crypto.randomBytes(12)` and records the `16`-byte (`128`-bit) GCM authentication tag (`{ iv, ciphertext, tag, encryptedAt }`).
- **AAD Context Binding:** `encryptTokenPair` / `decryptTokenPair` bind credentials to workspace/channel AAD strings with distinct `:access` and `:refresh` suffixes, preventing cross-tenant ciphertext transplants and access/refresh token swapping.
- **Zero-Downtime Key Rotation:** Constructor accepts `fallbackKeysHex` so `decrypt()` transparently verifies older ciphertexts and `reencrypt()` upgrades records to the active primary key. Failed verification or tampering throws `TokenDecryptionError` (`500 TOKEN_DECRYPTION_FAILED`) without exposing key material or plaintext.

---

## 7. Immutable Audit Log System

Implemented across `apps/api/src/models/audit-log.model.ts`, `apps/api/src/repositories/audit-log.repository.ts`, and `apps/api/src/services/audit.service.ts`:

- **Append-Only Enforcement:** `AuditLogSchema` defines `timestamps: { createdAt: true, updatedAt: false }` (`collection: 'audit_logs'`) and registers Mongoose pre-hooks blocking `updateOne`, `updateMany`, `findOneAndUpdate`, `deleteOne`, `deleteMany`, and `findOneAndDelete`.
- **Credential Redaction:** `sanitizeAuditPayload` recursively scrubs sensitive keys (`password`, `passwordHash`, `token`, `tokenHash`, `accessToken`, `refreshToken`, `secret`, `apiKey`, `authorization`, `cookie`, `encryptionKey`, `iv`, `ciphertext`, `tag`, `accessTokenEncrypted`, `refreshTokenEncrypted`) to `'[REDACTED]'` before writing diffs or metadata.
- **Audit Events Recorded:** Captures workspace creation/updates/deletion (`AuditTarget.WORKSPACE`), member invitations/role changes/removals (`AuditTarget.USER`), user logins/logouts, and future channel/video/moderation/quota events (`AuditAction`).
- **Query API:** `GET /api/v1/workspaces/:workspaceId/audit-logs` (guarded by `authenticate`, `requireWorkspaceMember`, `requirePermission(Permission.AUDIT_READ)`, and `AuditLogQuerySchema`) returns paginated workspace-scoped audit entries filterable by `action`, `targetType`, `targetId`, `userId`, `from`, and `to`.

---

## 8. Production Environment Security Checklist

Before production deployment (see also [PRODUCTION_GO_LIVE_SIGNOFF.md](PRODUCTION_GO_LIVE_SIGNOFF.md) and [SETUP.md](SETUP.md)):
- Set cryptographically random non-default `JWT_ACCESS_SECRET` (>=32 chars), `JWT_REFRESH_SECRET` (>=32 chars), and 64-hex `TOKEN_ENCRYPTION_KEY_HEX`.
- Configure explicit HTTPS frontend origins in `CORS_ORIGIN` (no `*` wildcards).
- Run `NODE_ENV=production` behind a TLS-terminating reverse proxy (`trust proxy` enabled, `Secure` cookies active, HSTS enabled).
- Ensure Redis (`REDIS_URL`) is reachable for multi-instance sliding-window rate limiting and brute-force coordination, and restrict MongoDB application role permissions on `audit_logs` to insert + find.
