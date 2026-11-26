# Model Context Protocol (MCP) Server Specification

**Document Version:** 1.0.0  
**Package:** `@yt-studio/mcp-server` (`packages/mcp-server`)  
**Related Documents:** [API.md](API.md) · [AUTH_SECURITY.md](AUTH_SECURITY.md) · [ARCHITECTURE.md](ARCHITECTURE.md)

---

## 1. Purpose & Architecture

`@yt-studio/mcp-server` exposes YT Automation Studio capabilities to MCP-compatible AI clients (such as Antigravity, Claude Desktop, and custom developer agents) through a strongly typed, workspace-scoped tool surface.

```mermaid
flowchart LR
    Client["MCP Client (IDE / AI Agent)"] -->|JSON-RPC over stdio / SSE| MCP["@yt-studio/mcp-server"]
    MCP -->|API Key + RBAC Context| API["@yt-studio/api (/api/v1)"]
    API --> Quota["Quota Engine & Audit Log"]
```

---

## 2. Registered Platform Tools (`packages/mcp-server/src/index.ts`)

| Tool Name | Operation Type | Quota Impact | Description |
| :--- | :--- | :--- | :--- |
| `list_videos` | Read | `0` (Mongo cache) / `1` | Lists channel videos filtered by `VideoPipelineStatus` |
| `get_channel_analytics` | Read | `0–1` | Fetches channel views, watch time, CTR, and retention metrics |
| `draft_video_script` | AI / Write | `0` YouTube / LLM Cost | Runs LangGraph Script Agent and saves an audited `AIGenerationAudit` |
| `update_video_metadata` | Write | `50` (if synced) | Updates title (`<=100` chars), description (`<=5000` chars), and tags (`<=500` chars) |
| `schedule_publish` | Write / Queue | `0` until publish | Schedules a staged video in BullMQ for automated publication |

---

## 3. Security & Guardrails

1. **Scoped Authentication:** Every MCP session requires a workspace-bound API key mapped to an RBAC role (`OWNER`, `ADMIN`, `EDITOR`, or `VIEWER`). Read-only `VIEWER` keys cannot invoke write tools (`update_video_metadata`, `schedule_publish`).
2. **Zod Validation:** All tool inputs are validated against `@yt-studio/shared` schemas before execution.
3. **Audit Trail:** Every MCP tool invocation generates an `AuditLogEntry` recording actor, workspace, target entity, and timestamp.
4. **Quota Protection:** Mutation tools check the workspace's daily YouTube quota budget (`QuotaConstants`) and abort with a structured error if the 85% circuit breaker is active.
