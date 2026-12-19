# Production Secrets Directory

Place Docker Swarm / Compose secret files in this directory for `docker-compose.prod.yml` (`*.txt` files are gitignored and never committed).

Required secret files (generate random secrets with `openssl rand -hex 32`):
- `redis_password.txt`
- `jwt_access_secret.txt`
- `jwt_refresh_secret.txt`
- `token_encryption_key_hex.txt` (exact 64 hex chars)
- `n8n_encryption_key.txt`
- `n8n_webhook_secret.txt`
- `n8n_api_key.txt`
- `google_client_secret.txt`
- `gemini_api_key.txt`
