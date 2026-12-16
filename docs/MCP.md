# Model Context Protocol (MCP) Server Specification

**Document Version:** 1.1.0  
**Package:** `@yt-studio/mcp-server` (`packages/mcp-server`)  
**Protocol Version:** `2025-03-26` (JSON-RPC 2.0 over `stdio`)  
**Related Documents:** [API.md](API.md) · [AUTH_SECURITY.md](AUTH_SECURITY.md) · [ARCHITECTURE.md](ARCHITECTURE.md)

---

## 1. Purpose & Architecture

`@yt-studio/mcp-server` exposes YT Automation Studio operations to MCP-compatible AI clients (such as Antigravity, Claude Desktop, and headless agent runners) through a strongly typed, workspace-scoped tool surface backed by `@yt-studio/shared` Zod contracts.

```mermaid
flowchart LR
    Client["MCP Client (IDE / AI Agent)"] -->|Newline-delimited JSON-RPC 2.0 over stdio| Transport["StdioMCPTransport"]
    Transport --> Auth["API Key + Scope + RBAC Guard"]
    Auth -->|POST /api/v1/mcp/auth/verify| API["@yt-studio/api (/api/v1)"]
    Auth --> Tools["MCPServer Tool Registry (6 Tools)"]
    Tools -->|InMemory or HttpStudioMCPBackendClient| API
    API --> Quota["YouTube Quota Engine (85% Circuit Breaker) & Audit Log"]
```

---

## 2. Quickstart & Client Configuration

### 2.1 Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `YT_STUDIO_API_URL` | `http://localhost:4000` | Base URL of `@yt-studio/api` for `RemoteHttpMCPKeyVerifier` and `HttpStudioMCPBackendClient` |
| `YT_STUDIO_API_KEY` | — | Optional default workspace API key (`ytk_live_...`) used if client does not pass `auth.apiKey` / `_meta.authorization` |

### 2.2 Building & Running via `stdio`

```bash
pnpm --filter @yt-studio/mcp-server build
YT_STUDIO_API_URL="http://localhost:4000" \
YT_STUDIO_API_KEY="ytk_live_your_workspace_key" \
node packages/mcp-server/dist/cli.js
```

Example MCP client JSON configuration:

```json
{
  "mcpServers": {
    "yt-automation-studio": {
      "command": "node",
      "args": ["packages/mcp-server/dist/cli.js"],
      "env": {
        "YT_STUDIO_API_URL": "http://localhost:4000",
        "YT_STUDIO_API_KEY": "ytk_live_your_workspace_key"
      }
    }
  }
}
```

---

## 3. Authentication, Scopes & JSON-RPC Lifecycle

### 3.1 Session Handshake & Key Resolution
1. Clients send `initialize` (with optional `params.auth.apiKey` or `params._meta.authorization: "Bearer ytk_live_..."`; falls back to `YT_STUDIO_API_KEY`).
2. Tokens are verified via `MCPApiKeyVerifier`:
   - `RemoteHttpMCPKeyVerifier` calls `POST /api/v1/mcp/auth/verify` against `@yt-studio/api`.
   - `InMemoryMCPKeyStore` hashes tokens with `hashMCPApiKey` (SHA-256) and matches digests with `crypto.timingSafeEqual`, rejecting missing, unknown, revoked, or expired keys.
3. On success, `initialize` returns negotiated `protocolVersion` (`2025-03-26`), server capabilities (`tools: { listChanged: false }`), and resolved `workspaceContext` (`workspaceId`, `role`, `scopes`).
4. `tools/list` automatically filters returned tools to match the caller's granted `WorkspaceKeyScope[]` and workspace RBAC `UserRole`.

### 3.2 Error Codes (`MCP_JSONRPC_ERROR`)

| Code | Name | Condition |
| :--- | :--- | :--- |
| `-32700` | `PARSE_ERROR` | Malformed JSON line received on `stdin` |
| `-32600` | `INVALID_REQUEST` | Invalid JSON-RPC 2.0 request envelope |
| `-32601` | `METHOD_NOT_FOUND` | Unknown JSON-RPC method |
| `-32602` | `INVALID_PARAMS` | Invalid protocol parameters, unknown tool name, or Zod schema rejection |
| `-32001` | `UNAUTHORIZED` | Missing, unrecognized, revoked, or expired workspace API key |
| `-32003` | `FORBIDDEN` | Caller's RBAC role (`VIEWER`) or API key scopes lack access to the requested tool |
| `-32603` | `INTERNAL_ERROR` | Backend failure or YouTube API quota circuit breaker active (`>= 85%`) |

---

## 4. Registered Platform Tools (`packages/mcp-server/src/tools.ts`)

| Tool Name | Minimum Role | Required Scope | Quota Impact | Description |
| :--- | :--- | :--- | :--- | :--- |
| `workspace_whoami` | `VIEWER` | `mcp:read` | `0` | Inspect authenticated `workspaceId`, `keyPrefix`, `role`, and `scopes` |
| `list_videos` | `VIEWER` | `videos:read` | `0` (cache) | Lists workspace videos filtered by `channelId`, `VideoPipelineStatus`, `privacyStatus`, or `search` |
| `get_channel_analytics` | `VIEWER` | `analytics:read` | `0–1` | Fetches channel views, watch time, engagement rate, CTR, and top videos across `7D`/`28D`/`90D` |
| `draft_video_script` | `EDITOR` | `videos:write` | `0` YouTube | Generates hook, timestamped sections, CTA, and `estimateScriptMetrics` duration |
| `update_video_metadata` | `EDITOR` | `videos:write` | `50` (if synced) | Patches title (`<=100` chars), description (`<=5000` chars), tags (`<=500` total chars), category, privacy |
| `schedule_publish` | `EDITOR` | `videos:write` | `50` (if synced) | Schedules staged video publication at ISO timestamp and advances status to `SCHEDULED` |

### 4.1 Tool Call Example (`tools/call`)

```json
{
  "jsonrpc": "2.0",
  "id": 42,
  "method": "tools/call",
  "params": {
    "name": "update_video_metadata",
    "arguments": {
      "videoId": "vid-1",
      "title": "YouTube Quota Circuit Breaker Architecture",
      "tags": ["youtube", "quota", "architecture"],
      "syncToYouTube": true
    }
  }
}
```

### 4.2 Security & Guardrails
- **Least-Privilege Scope + RBAC Enforcement:** Both the workspace RBAC role (`hasMinimumRole`) and granular `WorkspaceKeyScope[]` are checked before every `tools/list` filter and `tools/call` invocation. Read-only `VIEWER` keys never receive or execute mutation tools.
- **Zod Input Validation:** Every tool parses inputs with `@yt-studio/shared` Zod schemas prior to backend execution (`ListVideosQuerySchema`, `GetChannelAnalyticsOverviewQuerySchema`, `UpdateVideoMetadataToolSchema`, `SchedulePublishToolSchema`).
- **Quota Circuit Breaker Protection:** Write mutations with `syncToYouTube: true` abort when daily YouTube Data API quota utilization reaches `85%` (`QuotaConstants.CIRCUIT_BREAKER_THRESHOLD_PERCENT`).
- **Audit Emission:** `MCPServer` emits structured `MCPAuditEvent` records (`ALLOWED`, `UNAUTHORIZED`, `FORBIDDEN`, `ERROR`) for every `initialize`, `tools/list`, and `tools/call` request.
