# n8n Workflow Templates & Deployment Hardening

This directory is mounted read-only into the hardened `yt-studio-n8n` container at `/home/node/.n8n/templates`.

## Security Controls Applied (`docker-compose.yml`)
- **Pinned Engine Image:** Avoids floating `:latest` drift via `N8N_IMAGE_TAG` (default `1.80.3`).
- **Credential Encryption at Rest:** Requires `N8N_ENCRYPTION_KEY` (override in production).
- **Disabled Host Shell / Arbitrary File Nodes:** `NODES_EXCLUDE` disables `executeCommand`, `readWriteFile`, and `localFileTrigger`.
- **Environment Variable Isolation:** `N8N_BLOCK_ENV_ACCESS_IN_NODE=true` prevents workflow expressions from reading container secrets.
- **Public Swagger UI Disabled:** `N8N_PUBLIC_API_SWAGGERUI_DISABLED=true`.
- **Container Privilege Hardening:** `no-new-privileges:true` and strict file permissions (`N8N_ENFORCE_SETTINGS_FILE_PERMISSIONS=true`).
