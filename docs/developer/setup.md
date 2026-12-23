# openKMS Developer Environment Setup

Full environment reference: [Configuration](configuration.md).


### The database lives behind a tunnel

On a machine whose Postgres is the cluster's (`svc/postgres-service` in `mlops-hub`), `localhost:5432` is a
`kubectl port-forward`, not a local server. A forward is bound to a pod: when that pod is replaced — node restart, laptop
sleeping overnight, a probe-triggered container restart — the tunnel dies and the next `./dev.sh` fails inside
`ensure_pgvector` with `ConnectionRefusedError`, which reads like a broken database rather than a missing tunnel.

Start one when you need it — nothing polls it in the background:

```bash
kubectl -n mlops-hub port-forward svc/postgres-service 5432:5432 &
```

`./dev.sh` says so by name when the port is not listening, instead of letting `ensure_pgvector` raise
`ConnectionRefusedError`. Same command with `svc/minio-service 9000:9000` when document upload is in use.

## Overview

- **Backend** (`backend/`): FastAPI service with PostgreSQL, uses PaddleOCRVL for document parsing
- **VLM Server** (`vlm-server/`): MLX-VLM server at `http://localhost:8101` – required by PaddleOCRVL as VLM backend
- **Frontend** (`frontend/`): React/Vite app; **`frontend/src/index.scss`** loads **`_css-variables`**, **`_global`**, and **`_utilities`**. Compile-time **`_tokens`** / **`_mixins`**. See [design-system.md](design-system.md).
- **Gates need ripgrep** (`brew install ripgrep` / `apt-get install ripgrep`): `backend/check.sh` and the frontend style checks grep with `rg` and stop with a message when it is missing. The CI jobs install it.

### Database Setup
Login to postgres as superuser and run:

```sql
CREATE USER openkms_user WITH PASSWORD 'openkms_user_password';
CREATE DATABASE openkms;
GRANT ALL PRIVILEGES ON DATABASE openkms TO openkms_user;

-- Required for PostgreSQL 15+: allow openkms_user to create tables in public schema
\c openkms
GRANT ALL ON SCHEMA public TO openkms_user;
GRANT CREATE ON SCHEMA public TO openkms_user;
```

### pgvector (semantic search & KB embeddings)

Vector search and FAQ/chunk embeddings require the **pgvector** extension in PostgreSQL.

1. Install pgvector for your server (examples):
   - **macOS:** `brew install pgvector`
   - **Docker:** use a Postgres image with pgvector (e.g. [`pgvector/pgvector`](https://github.com/pgvector/pgvector#docker-images)) or install `postgresql-<major>-pgvector` in the container.
2. As a superuser (or a role that can create extensions), run:

```sql
\c openkms
CREATE EXTENSION IF NOT EXISTS vector;
```

If the API returns **503** with *Vector search requires the pgvector extension…*, install pgvector and run `CREATE EXTENSION IF NOT EXISTS vector;` on the openKMS database.

When starting the backend with **`backend/dev.sh`**, `scripts/ensure_pgvector.py` runs first to verify or create the extension (and may help in some Docker setups).

### Document Parsing Solution

Dependence packages are:
```
paddleocr==3.4.0
paddlepaddle==3.3.0
paddlex[ocr]==3.4.2
# Required by GenAIClient when using remote VLM backend (mlx-vlm-server, vllm-server, etc.)
openai>=1.0.0
# For paddleocr vl model, numpy version should less than 2.4
numpy==2.3.5
```

Example code are:
```python
from pathlib import Path
from paddleocr import PaddleOCRVL

input_file = "..."
output_path = Path("./output")

pipeline = PaddleOCRVL(
  vl_rec_backend="mlx-vlm-server", 
  vl_rec_server_url="http://localhost:8101/",
  vl_rec_api_model_name="PaddlePaddle/PaddleOCR-VL-1.5",
  vl_rec_max_concurrency=3,
  )

output = pipeline.predict(input=input_file)

pages_res = list(output)

output = pipeline.restructure_pages(pages_res)

for res in output:
    res.print()  ## print structured prediction
    res.save_to_json(save_path="output")  ## save structured JSON for this page
    res.save_to_markdown(save_path="output")  ## save markdown for this page
```

### Dev servers and auto-reload

**`backend/dev.sh`** (port **8102**) and **`qa-agent/dev.sh`** (port **8103**) restart on save. The watch covers code
only (`--reload-dir app` / `--reload-dir qa_agent`), so editing `alembic/`, `scripts/`, or `.env` needs a manual restart.
`OPENKMS_DEV_RELOAD=0` runs without a reloader, as production does.

The reloader keeps the listening socket in the parent, so a child that dies before accepting leaves a port that accepts
connections and never answers; `lsof -nP -iTCP:8102 -sTCP:LISTEN` naming the reloader pid while the child is gone is the
tell.

### Backend Integration

Document parsing runs via the `openkms-cli` pipeline (invoked by procrastinate jobs), which uses PaddleOCRVL with mlx-vlm-server as the VLM backend. Pipeline configurations can link to API models for VLM URL and model name. The backend itself does not run PaddleOCR directly.

### VLM URL and embedding configuration

- **`OPENKMS_VLM_URL`** (backend **`.env`**) must point at the **mlx-vlm** HTTP server (default **`http://localhost:8101`**), i.e. document vision parsing — **not** an OpenAI-compatible **`/api/v1`** base URL used for chat/embeddings.
- **`OPENKMS_VLM_API_KEY`** and **`OPENKMS_EMBEDDING_MODEL_*`** are **not** read by the FastAPI app. Put **`OPENKMS_VLM_API_KEY`** in **`openkms-cli/.env`** if your VLM endpoint requires a key. **`OPENKMS_EMBEDDING_MODEL_*`** in **`openkms-cli/.env`** is optional: **`kb-index`** normally loads credentials from **`GET /internal-api/models/kb-embedding-credentials`** after API auth; set env overrides only if you need a different endpoint than the KB’s stored embedding model.

**Full stack setup:**

1. Start vlm-server (mlx-vlm) for VLM inference:
   ```bash
   cd vlm-server && ./start.sh
   ```

2. Install backend dependencies (pyproject.toml + uv.lock for reproducible installs):
   ```bash
   cd backend && uv sync
   ```
   Or with pip: `pip install -e .` (installs from pyproject.toml). Regenerate lock: `uv lock`

3. Run database migrations and start the backend (default port 8102):
   ```bash
   cd backend && alembic upgrade head && uvicorn app.main:app --reload --port 8102
   ```

### Authentication

**Modes:** set `OPENKMS_AUTH_MODE` on the backend to `oidc` (default) or `local`. The frontend discovers the active mode via `GET /api/auth/public-config`; set `VITE_AUTH_MODE` only as a fallback when the API is unreachable (e.g. offline build checks), and keep it consistent with the backend to avoid the compatibility banner.

#### Local auth (no external IdP)

1. Backend: `OPENKMS_AUTH_MODE=local`, run migrations (`alembic upgrade head`) for the `users` table.
2. Frontend: `VITE_AUTH_MODE=local`.
3. Optional: `OPENKMS_ALLOW_SIGNUP=false` to disable public registration after the first admin exists. The **first** signup is always admin.
4. **openkms-cli**: `OPENKMS_AUTH_MODE=local`, `OPENKMS_CLI_BASIC_USER`, `OPENKMS_CLI_BASIC_PASSWORD` (must match backend). Use only on trusted networks without TLS.

#### OIDC setup (any standards-compliant IdP)

Browser authentication is handled by the backend BFF; the SPA never holds OIDC tokens. Full model: [Authentication](authentication.md). The backend is a **confidential OIDC client** using Authorization Code + PKCE, state, and optional `offline_access` (for server-side refresh).

1. **IdP client** (e.g. `openkms-backend` in Keycloak):
   - Enable authorization code flow; PKCE is sent by the backend.
   - **Redirect URI**: `OPENKMS_OIDC_REDIRECT_URI` (default `http://localhost:8102/login/oauth2/code/oidc`).
   - **Post-logout redirect**: the SPA origin (e.g. `http://localhost:5173`).
   - Allow `offline_access` only if the client/user is allowed to use it, then set `OPENKMS_OIDC_REQUEST_OFFLINE_ACCESS=true`; otherwise leave the default `false` (Keycloak may reject code exchange with `not_allowed`).

2. **Backend env** (`.env`):
   ```
   OPENKMS_AUTH_MODE=oidc
   OPENKMS_OIDC_ISSUER=http://localhost:8081/realms/openkms
   OPENKMS_OIDC_CLIENT_ID=openkms-backend
   OPENKMS_OIDC_CLIENT_SECRET=...
   OPENKMS_OIDC_REDIRECT_URI=http://localhost:8102/login/oauth2/code/oidc
   OPENKMS_OIDC_POST_LOGOUT_CLIENT_ID=openkms-backend
   OPENKMS_FRONTEND_URL=http://localhost:5173
   ```
   The backend loads `{issuer}/.well-known/openid-configuration` for JWKS and OAuth endpoints.

3. **Frontend env**: only the fallback matters, and only when `public-config` is unreachable:
   ```
   VITE_AUTH_MODE=oidc
   ```
   No OIDC client id/secret or redirect URI lives in the SPA.

4. **openkms-cli client** (machine / client credentials):

   Create a **confidential** client in your IdP (Keycloak example: enable client credentials, service account):
   - **Client ID**: `openkms-cli` (must be listed in backend **`OPENKMS_INTERNAL_SERVICE_CLIENT_IDS`**)
   - Set **`OPENKMS_OIDC_TOKEN_URL`** (IdP `token_endpoint`), **`OPENKMS_CLI_OIDC_CLIENT_ID`**, and **`OPENKMS_CLI_OIDC_CLIENT_SECRET`** in `openkms-cli/.env` (**qa-agent** uses the same **`OPENKMS_AUTH_MODE`** and **`OPENKMS_OIDC_TOKEN_URL`** plus **`OPENKMS_QA_AGENT_OIDC_CLIENT_*`**).

**Logout errors from the IdP**: ensure the SPA origin is allowed as a post-logout redirect for the backend client.

**Console access (OIDC)**: Realm role **`admin`** in JWT `realm_access.roles` still grants full console access (all keys from `security_permissions`). For other users, each string in `realm_access.roles` must match a **`security_roles.name`** row in PostgreSQL; that role’s permission keys (from **Permission management**) apply. Align IdP role names with security role names (e.g. `member`, `content-editor`). Other IdPs with different claim shapes may require extending JWT parsing in `auth.py` / `permission_resolution.py`.