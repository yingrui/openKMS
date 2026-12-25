# Configuration

Developer/operator reference. For the session model and IdP client registration, see [Authentication](authentication.md) and [Setup — OIDC setup](setup.md#oidc-setup-any-standards-compliant-idp).

Cross-cutting configuration that doesn't belong to one feature page. Canonical source: [`backend/app/config.py`](https://github.com/yingrui/openKMS/blob/main/backend/app/config.py); ready-to-edit example: [`backend/.env.example`](https://github.com/yingrui/openKMS/blob/main/backend/.env.example).

## Backend dependencies

- `pyproject.toml` + `uv.lock`; install with `uv sync` (the project venv has **no `pip`** — `uv pip install` is the
  equivalent). Default PyPI index is **Aliyun** (`[[tool.uv.index]]` in `pyproject.toml`); `uv.lock` pins
  `mirrors.aliyun.com` URLs. Regenerate after dependency edits: `cd backend && uv lock`. Docker builds also pass
  `UV_INDEX_URL` / `UV_EXTRA_INDEX_URL` (see `docker/README.md`). `uv tool install` runs outside the project and
  so ignores `[[tool.uv.index]]` — give it `--default-index https://mirrors.aliyun.com/pypi/simple/`, or put the
  same index (with `default = true`) in `~/.config/uv/uv.toml`.
- **pgvector**: FAQ/chunk list excludes `embedding` when pgvector is not installed (`has_embedding=false`). Semantic search returns 503 with install instructions. `backend/dev.sh` runs `scripts/ensure_pgvector.py` on start to check / create the extension and optionally auto-install in Docker.

## Loading `.env`

`app/config.py` loads **`backend/.env`** at import (`load_dotenv` plus pydantic-settings' `env_file`). Exported
environment variables always win over the file.

| Variable | Default | Read by |
|---|---|---|
| `OPENKMS_ENV_FILE` | `backend/.env` | `app/config.py` at import — overrides the path for both `load_dotenv` and pydantic-settings; `tests/conftest.py` points it at a nonexistent file so the suite ignores a developer's `.env` |

The test suite is hermetic with one exception: **`OPENKMS_DATABASE_*` is still read from `backend/.env`** (the
documented setup keeps the database connection there), so `./check.sh` connects to the same database `dev.sh` does.
Everything else — auth mode, storage credentials, OIDC — comes from the code defaults or the job environment.

## Storage (S3 / MinIO, required for upload)

Standard AWS env names — no `OPENKMS_` prefix:

| Variable | Purpose |
|---|---|
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Required for storage to be considered enabled |
| `AWS_ENDPOINT_URL` | MinIO base URL (e.g. `http://localhost:9000`); omit for real S3 |
| `AWS_BUCKET_NAME` | Bucket name (default `openkms`) |
| `AWS_REGION` | Region (default `us-east-1`) |

Documents land under `documents/{file_hash}/` (legacy `{file_hash}/` still read until migrated); articles under `articles/{id}/`; wiki spaces under `wiki/{space_id}/`. Dev: Vite proxies `/buckets/openkms` to MinIO for image loads. Console **Object storage** (`/console/storage`, `console:storage`) lists bucket metadata, creates folder placeholders, and moves prefixes/objects (no download).

## Database

| Variable | Default |
|---|---|
| `OPENKMS_DATABASE_HOST` | `localhost` |
| `OPENKMS_DATABASE_PORT` | `5432` |
| `OPENKMS_DATABASE_USER` | `postgres` |
| `OPENKMS_DATABASE_PASSWORD` | empty |
| `OPENKMS_DATABASE_NAME` | `openkms` |

`backend/dev.sh` ensures pgvector and runs Alembic; the Docker image runs Alembic in its `CMD`. The API never creates tables on startup.

## Authentication

| Variable | Default | Purpose |
|---|---|---|
| `OPENKMS_AUTH_MODE` | `oidc` | `oidc` (default) or `local` |
| `OPENKMS_ALLOW_SIGNUP` | `true` | Local mode: allow self-signup; **first** registered user becomes admin |
| `OPENKMS_LOCAL_JWT_EXP_HOURS` | `168` | Local JWT lifetime for non-browser credentials (e.g. personal API keys); browser local sessions use `OPENKMS_LOCAL_SESSION_JWT_MINUTES` |
| `OPENKMS_SESSION_IDLE_MINUTES` | `30` | Sliding idle timeout for an `auth_sessions` row; activity extends it up to the absolute cap. |
| `OPENKMS_SESSION_ABSOLUTE_HOURS` | `12` | Hard session cap; reaching it requires re-authentication even if active. |
| `OPENKMS_LOCAL_SESSION_JWT_MINUTES` | `30` | Access JWT lifetime for local browser sessions. |
| `OPENKMS_SESSION_COOKIE_SECURE` | `false` | Set `Secure` on `openkms_session`; enable behind HTTPS in production. |
| `OPENKMS_CLI_BASIC_USER` / `OPENKMS_CLI_BASIC_PASSWORD` | empty | Local mode: HTTP Basic for `openkms-cli` |
| `OPENKMS_QA_AGENT_BASIC_USER` / `OPENKMS_QA_AGENT_BASIC_PASSWORD` | empty | Local mode: HTTP Basic for `qa-agent` (separate from CLI) |
| `OPENKMS_SECRET_KEY` | dev value | Sign **`openkms_session`** cookie (local + OIDC) and local HS256 JWTs; dev fallback for data-source encryption — **rotate in production** |

### OIDC

| Variable | Default | Purpose |
|---|---|---|
| `OPENKMS_OIDC_ISSUER` | (derived) | Explicit issuer URL; falls back to `${AUTH_SERVER_BASE_URL}/realms/${REALM}` |
| `OPENKMS_OIDC_AUTH_SERVER_BASE_URL` | `http://localhost:8081` | |
| `OPENKMS_OIDC_REALM` | `openkms` | |
| `OPENKMS_OIDC_CLIENT_ID` | `openkms-backend` | Confidential client used by the backend |
| `OPENKMS_OIDC_CLIENT_SECRET` | empty | |
| `OPENKMS_OIDC_REQUEST_OFFLINE_ACCESS` | `false` | Request `offline_access` (offline token). Keycloak may return `CODE_TO_TOKEN_ERROR not_allowed` when the client/user lacks the offline_access role. |
| `OPENKMS_OIDC_REDIRECT_URI` | `http://localhost:8102/login/oauth2/code/oidc` | Must match the IdP registration |
| `OPENKMS_OIDC_POST_LOGOUT_CLIENT_ID` | `openkms-backend` | Sent on RP-initiated logout; must match the backend client |
| `OPENKMS_INTERNAL_SERVICE_CLIENT_IDS` | `openkms-cli,qa-agent` | Comma-separated OIDC client ids allowed on `/internal-api`; first id is `local-cli` JWT `azp` |
| `OPENKMS_FRONTEND_URL` | `http://localhost:5173` | SPA origin (CORS, redirects) |
| `OPENKMS_BAIDU_BOS_BUCKET` | *(required for baidu-doc-parse)* | Private Baidu BOS bucket for temporary document staging |
| `OPENKMS_BAIDU_BOS_ACCESS_KEY` | *(required)* | **IAM Access Key ID** for BOS (not the OCR API Key) |
| `OPENKMS_BAIDU_BOS_SECRET_KEY` | *(required)* | **IAM Secret Access Key** for BOS |
| `OPENKMS_BAIDU_BOS_ENDPOINT` | `bj.bcebos.com` | BOS region endpoint |
| `OPENKMS_BAIDU_BOS_PREFIX` | `openkms-temp` | Object key prefix for staged files (keep short for presigned URL length) |
| `OPENKMS_BAIDU_BOS_PRESIGN_TTL_SECONDS` | `3600` | Presigned GET URL TTL for Baidu **`file_url`** submit |
| `OPENKMS_BAIDU_FILE_URL_SUBMIT_RETRIES` | `3` | On Baidu **`282112` / url download timeout**, re-mint presigned URL and re-submit |
| `OPENKMS_BAIDU_FILE_URL_RETRY_DELAY_SECONDS` | `20` | Pause between **`file_url`** submit retries |
| `OPENKMS_BAIDU_FILE_URL_SUBMIT_TIMEOUT_SECONDS` | `600` | HTTP timeout for task submit POST (Baidu-side download timeout is not configurable) |

## Document parsing (VLM)

| Variable | Default | Purpose |
|---|---|---|
| `OPENKMS_VLM_URL` | `http://localhost:8101` | OpenAI-compatible VLM endpoint |
| `OPENKMS_VLM_MODEL` | `mlx-community/Qwen2-VL-2B-Instruct-4bit` | Default model name |
| `OPENKMS_PADDLEOCR_VL_SERVER_URL` / `OPENKMS_PADDLEOCR_VL_MODEL` | PaddleOCR-VL defaults | **Deprecated** aliases used by older pipelines; prefer `OPENKMS_VLM_*` |
| `OPENKMS_EXTRACTION_MODEL_ID` | unset | `api_models.id` for the LLM that extracts document metadata; falls back to channel/default settings |
| `OPENKMS_PIPELINE_TIMEOUT_SECONDS` | `3600` | Worker timeout for `openkms-cli pipeline run` (VLM parse + extraction) |

## Embedded agent (LangGraph wiki / future surfaces)

| Variable | Default | Purpose |
|---|---|---|
| `OPENKMS_AGENT_MODEL_ID` | unset | `api_models.id` for in-app agent LLM calls (knowledge map designer, ontology explore, Deep Agents) when `OPENKMS_DEEP_AGENT_MODEL_ID` is unset; else the first available LLM |
| `OPENKMS_AGENT_MAX_OUTPUT_TOKENS` | `65537` | Upper bound on completion length passed as `max_tokens`; raise if your model supports more |
| `OPENKMS_AGENT_RECURSION_LIMIT` | `200` | Max LangGraph supersteps per turn (each tool+model cycle uses steps; bulk get/upsert needs a high value) |
| `OPENKMS_AGENT_LOG_LEVEL` | `INFO` | Project Deep Agents turn logs (`agent_turn_start` / `agent_turn_done`; **`agent_turn_failed` at ERROR**). See [Agents — Observability](project-agent-runtime.md#observability-without-langfuse). |
| `OPENKMS_BACKEND_LOG_LEVEL` | — | Optional root log level for all `app.*` loggers when set |
| `OPENKMS_AGENT_SANDBOX_TIMEOUT_SECONDS` | `60` | Python sandbox in project workspace (Deep Agents `execute`) |
| `OPENKMS_AGENT_LLM_EXTRA_BODY` | unset | Optional JSON merged into OpenAI-compat **`extra_body`**. Used independently by **Knowledge Map Designer** (`agent.shared` wrappers) and **Deep Agents** (`deep_agents.llm_chat`). After the merge, the **provider's** `off` fragment (`api_providers.config.thinking.off`) is applied — every vendor spells the toggle differently, and a stale `enable_thinking` is dropped when a fragment is applied. With no fragment, nothing extra is sent and the model's own default applies. Shared primitives live in **`app.services.openai_compat`**. |
| `OPENKMS_AGENT_LLM_REASONING_CONTENT_SHIM` | unset | **auto**: inject **`reasoning_content`** on assistant messages for every **base_url** except **`api.openai.com`** (covers generic OpenAI-compat proxies, including DeepSeek). Same env is read by Designer and Deep Agents façades separately. **`true`** / **`1`**: always inject. **`false`** / **`0`**: never inject. Legacy alias: **`OPENKMS_AGENT_DASHSCOPE_REASONING_SHIM`**. |
| `OPENKMS_AGENT_KB_QA_MAX_CONTEXT_MESSAGES` | `120` | Max prior messages included in **`conversation_history`** for one KB / evaluation / FAQ-assist qa-agent call. |
| `LANGFUSE_SECRET_KEY` | unset | With **`LANGFUSE_PUBLIC_KEY`** and **`LANGFUSE_BASE_URL`**, enables Langfuse on **Deep Agents** (same keys as qa-agent). |
| `LANGFUSE_PUBLIC_KEY` | unset | Langfuse public key (shared by backend agents + qa-agent when both run in the same environment). |
| `LANGFUSE_BASE_URL` / `LANGFUSE_HOST` | unset | Langfuse server URL. **Required** for tracing (same rule as qa-agent); if unset, no traces are sent. |
| `LANGFUSE_TRACE_STREAMING` | `true` | Attach Langfuse callback to **streaming** agent turns when tracing is enabled; set **false** to trace only non-streaming if OTel noise. |
| `LANGFUSE_HEALTHCHECK` | `true` | Probe `{base}/api/public/health` before attaching callbacks; also used by Console health. |
| `LANGFUSE_HEALTHCHECK_RETRY_SECONDS` | `60` | Backoff between health probes while Langfuse is considered down. |

## QA agent (standalone ``qa-agent/`` service)

**LLM:** When **`OPENKMS_LLM_MODEL_*`** are unset, qa-agent calls **`GET /internal-api/models/llm-defaults`** (internal service client only — same as openkms-cli on **`document-parse-defaults`**). If qa-agent uses a distinct IdP client id, add it to backend **`OPENKMS_INTERNAL_SERVICE_CLIENT_IDS`**. Local mode: **`OPENKMS_QA_AGENT_BASIC_*`** on qa-agent (and backend). OIDC: **`OPENKMS_QA_AGENT_OIDC_CLIENT_*`**. Backend allowlist: **`OPENKMS_INTERNAL_SERVICE_CLIENT_IDS`**. Docker Compose sets app service env via **`environment`** only; override **`${…}`** substitution with **`docker/.env`** (see **`docker/.env.example`**, **`docker/README.md`**).

Same OpenAI-compat **thinking** handling as the backend in-app agents: optional JSON **`extra_body`**, then the provider's `off` fragment is applied (nothing when the provider defines none); **`reasoning_content`** is injected on outgoing assistant rows when the shim is on (see `OPENKMS_AGENT_LLM_*` rows above). You can set either the **`OPENKMS_LLM_*`** names below or reuse the **`OPENKMS_AGENT_*`** names so one block of env works for both.

| Variable | Default | Purpose |
|---|---|---|
| `OPENKMS_BACKEND_URL` | `http://localhost:8102` | Backend base URL for search APIs and LLM default fetch |
| `OPENKMS_AUTH_MODE` | unset | **`local`** or **`oidc`** — must match backend (same name as openkms-cli) |
| `OPENKMS_OIDC_TOKEN_URL` | unset | Required in OIDC mode; IdP `token_endpoint` (same name as openkms-cli) |
| `OPENKMS_QA_AGENT_BASIC_USER` / `OPENKMS_QA_AGENT_BASIC_PASSWORD` | unset | Local mode HTTP Basic (must match backend **`OPENKMS_QA_AGENT_BASIC_*`**) |
| `OPENKMS_QA_AGENT_OIDC_CLIENT_ID` / `OPENKMS_QA_AGENT_OIDC_CLIENT_SECRET` | `qa-agent` / unset | OIDC client credentials (id must appear in backend **`OPENKMS_INTERNAL_SERVICE_CLIENT_IDS`**) |
| `OPENKMS_QA_AGENT_RECURSION_LIMIT` | `200` | Max LangGraph supersteps per KB Q&A turn (generate ↔ tools). **Alias:** `OPENKMS_AGENT_RECURSION_LIMIT`. Without this, LangGraph defaults to **25** (ontology-heavy questions hit it quickly). |
| `OPENKMS_QA_AGENT_LOG_LEVEL` | `INFO` | **INFO**: turn summary, tool name/count; **DEBUG**: tool I/O payloads, questions, per LangGraph event gaps |

## Backend worker + scheduler + CLI subprocess

Set on **`backend/.env`**. The worker injects **`OPENKMS_CLI_*`** into every **openkms-cli** subprocess; worker/scheduler use **`OPENKMS_WORKER_*`** for heartbeats.

| Variable | Default | Purpose |
|---|---|---|
| `OPENKMS_WORKER_BASIC_USER` / `OPENKMS_WORKER_BASIC_PASSWORD` | unset | Local mode HTTP Basic for worker/scheduler heartbeats |
| `OPENKMS_WORKER_OIDC_CLIENT_ID` / `OPENKMS_WORKER_OIDC_CLIENT_SECRET` | unset | OIDC for worker/scheduler; id in **`OPENKMS_INTERNAL_SERVICE_CLIENT_IDS`** |
| `OPENKMS_CLI_OIDC_CLIENT_ID` / `OPENKMS_CLI_OIDC_CLIENT_SECRET` | `openkms-cli` / unset | OIDC for worker-spawned openkms-cli; id in **`OPENKMS_INTERNAL_SERVICE_CLIENT_IDS`** |
| `OPENKMS_OIDC_TOKEN_URL` | unset | IdP `token_endpoint` for CLI (and worker OIDC when issuer discovery is not used) |

## openkms-cli (standalone / extra)

| Variable | Default | Purpose |
|---|---|---|
| `OPENKMS_OIDC_TOKEN_URL` | unset | Same as backend when running CLI from a shell; worker jobs use **`backend/.env`** |
| `OPENKMS_CLI_OIDC_CLIENT_ID` / `OPENKMS_CLI_OIDC_CLIENT_SECRET` | `openkms-cli` / unset | Optional override in **`openkms-cli/.env`** for direct CLI use |
| `OPENKMS_CLI_LOG_LEVEL` | `INFO` | **`openkms_cli.*`** logs to stderr (visible in job Worker output); e.g. **`DEBUG`** for Baidu **`file_url`** diagnostics |
| `OPENKMS_LLM_MODEL_BASE_URL` | unset | Override LLM base URL (skip backend fetch for this field) |
| `OPENKMS_LLM_MODEL_NAME` | unset | Override model name |
| `OPENKMS_LLM_MODEL_API_KEY` | unset | Override API key |
| `OPENKMS_LLM_EXTRA_BODY` | unset | Optional JSON merged into ChatOpenAI **`extra_body`** for the QA agent. **Alias:** **`OPENKMS_AGENT_LLM_EXTRA_BODY`**. After merge, the provider's `off` fragment is applied (the legacy `enable_thinking` flag is dropped); nothing is forced when the provider defines no fragment. |
| `OPENKMS_LLM_REASONING_CONTENT_SHIM` | unset | Same semantics as **`OPENKMS_AGENT_LLM_REASONING_CONTENT_SHIM`**. **Aliases:** **`OPENKMS_AGENT_LLM_REASONING_CONTENT_SHIM`**, **`OPENKMS_AGENT_DASHSCOPE_REASONING_SHIM`**. |
| `LANGFUSE_SECRET_KEY` | unset | With **`LANGFUSE_PUBLIC_KEY`** (and optional **`LANGFUSE_BASE_URL`**), enables Langfuse tracing for **`/ask`** and (by default) **`/ask/stream`**. |
| `LANGFUSE_PUBLIC_KEY` | unset | Public key for Langfuse SDK. |
| `LANGFUSE_BASE_URL` | unset | Langfuse server URL (e.g. cloud or self-hosted). |
| `LANGFUSE_TRACE_STREAMING` | `true` | When **true**, attach Langfuse callback to streaming runs; set **false** to trace only non-streaming **`/ask`** if async streaming causes OpenTelemetry warnings. |

## App and operator behavior

| Variable | Default | Purpose |
|---|---|---|
| `OPENKMS_APP_TITLE` | `openKMS Backend` | Title shown on FastAPI's OpenAPI docs |
| `OPENKMS_APP_VERSION` | `0.1.0` | Reported in `/openapi.json` |
| `OPENKMS_DEBUG` | `false` | Verbose API logging |
| `OPENKMS_SQL_ECHO` | `false` | Log every SQL statement (independent of debug) |
| `OPENKMS_BACKEND_URL` | `http://localhost:8102` | Passed to the worker so `openkms-cli --api-url` is correct |

## Permission and data-security flags

| Variable | Default | Purpose |
|---|---|---|
| `OPENKMS_PERMISSION_CATALOG_CACHE_SECONDS` | `5` | In-process TTL for `GET /api/auth/permission-catalog`; `0` disables. Cleared when admins mutate `security_permissions`. |
| `OPENKMS_ENFORCE_PERMISSION_PATTERNS_STRICT` | `false` | When `true`, every authenticated `/api` request must match a catalog `backend_api_pattern` and the user must hold that key |
| `OPENKMS_ENFORCE_RESOURCE_ACL` | `false` | Default-closed Layer 2: resources without ACL rows are denied (`OPENKMS_ENFORCE_GROUP_DATA_SCOPES` is an alias) |
| `OPENKMS_PERMISSION_PATTERN_CACHE_TTL_SECONDS` | `60` | TTL for compiled permission patterns loaded from `security_permissions` |
| `OPENKMS_ENFORCE_GROUP_DATA_SCOPES` | (alias) | Same as `OPENKMS_ENFORCE_RESOURCE_ACL` |
| `OPENKMS_DATASOURCE_ENCRYPTION_KEY` | unset | Fernet key (base64) used to encrypt `data_sources` credentials, **connector** secrets (`connectors.secrets_encrypted`), and **Kubernetes** kubeconfigs (`kubernetes_clusters.kubeconfig_encrypted`); required before storing those values |

## Contributor / AI agent rules

`AGENTS.md` at the repo root (coding behavior, docs-before-commit, Alembic, frontend verification). Doc editing conventions: [Doc conventions for AI agents](doc-conventions.md).
