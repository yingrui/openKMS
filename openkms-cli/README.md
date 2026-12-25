# openkms-cli

Command-line tools for **document parsing** and **pipeline** steps. The openKMS worker runs this as a subprocess.

## Configuration

Set variables in **`.env`** (this package’s `.env`, then the current directory’s `.env`). Names and defaults are defined in **`openkms_cli/settings.py`** — each env var is explicit there. CLI flags override `.env` when you pass them.

Copy **`openkms-cli/.env.example`** and adjust. For auth against the API, match **`OPENKMS_AUTH_MODE`** with the backend (`oidc` vs `local`).

**Embeddings (kb-index):** With **`OPENKMS_API_URL`** and the same auth as other CLI calls, **`kb-index`** calls **`GET {OPENKMS_API_URL}/internal-api/models/kb-embedding-credentials?knowledge_base_id=…`** (same pattern as **`document-parse-defaults`**) and receives **`base_url`**, **`model_name`**, and **`api_key`**. There are **no** `--embedding-model-*` CLI flags. Optional **`OPENKMS_EMBEDDING_MODEL_*`** in this `.env` override those values when needed.

**VLM (document parse / paddleocr pipeline):** When **`OPENKMS_VLM_URL`**, **`OPENKMS_VLM_MODEL`**, or **`OPENKMS_VLM_API_KEY`** are unset (and no key in settings), the CLI calls **`GET {OPENKMS_API_URL}/internal-api/models/document-parse-defaults`** with the same auth as other CLI API calls (**HTTP Basic** in local mode, **client credentials** in OIDC). If **`OPENKMS_VLM_MODEL`** is set in the environment, the request includes **`?model_name=...`** so the backend returns that model’s URL and key when it has the **`document-parse`** capability (matched by name), otherwise the default document-parse row (same as omitting the query). Merge **`base_url`**, **`model_name`**, and **`api_key`** from the JSON response. Override any value with **`OPENKMS_VLM_*`** in `.env` when needed.

**Baidu Cloud (baidu-doc-parse pipeline):** Set **`OPENKMS_BAIDU_CLOUD_API_KEY`**, **`OPENKMS_BAIDU_CLOUD_SECRET_KEY`**, and **`OPENKMS_BAIDU_BOS_BUCKET`** (private bucket; disable hotlink protection). The CLI uploads each document to BOS, submits a **presigned `file_url`** to paddle-vl-parser, then deletes the staged object. Optional: **`OPENKMS_BAIDU_BOS_ENDPOINT`**, **`OPENKMS_BAIDU_BOS_PREFIX`**, **`OPENKMS_BAIDU_BOS_PRESIGN_TTL_SECONDS`**, **`BAIDU_*_URL`**. Install the **`baidu`** extra: `uv pip install -e ".[baidu,pipeline]"`.

## Install

```bash
cd openkms-cli
uv pip install -e .                    # CLI only, into the active venv
uv pip install -e ".[parse]"           # + PaddleOCR-VL parsing (needs mlx-vlm-server)
uv pip install -e ".[pipeline]"        # + S3 upload/download
uv pip install -e ".[parse,pipeline,metadata]"   # + metadata extraction
uv pip install -e ".[kb]"              # + knowledge-base indexing
```

Or as a standalone tool on `PATH` — which is what the worker calls (`backend/app/jobs/cli_subprocess.py`
prefers `OPENKMS_CLI_EXECUTABLE`, then `openkms-cli` on `PATH`, then `python -m openkms_cli`):

```bash
cd openkms-cli
uv tool install --force ".[pipeline,metadata,kb]"    # add `,parse` if documents are parsed in this environment
```

The venv this repo runs on is created by `uv`, which does not install `pip`; use `uv pip install` rather than `pip`.
`uv tool install` does not read a project's `[[tool.uv.index]]`, so a China mirror has to come from
`--default-index https://mirrors.aliyun.com/pypi/simple/` or `~/.config/uv/uv.toml`.

Python **≥ 3.10**.

## Tests

```bash
cd openkms-cli
uv pip install -e ".[dev]"
pytest tests/
```

Covers **`backend_defaults`** merge / fetch behavior (mocked HTTP), **`parser`** restructuring plus small layout helpers (no Paddle install required), and **`parse_result`** schema validation against `tests/fixtures/document_parse_result_minimal.json`.

**Parse result schema:** `schemas/document_parse_result.schema.json` defines the canonical `result.json` shape. Pipelines validate output via `openkms_cli.parse_result.validate_parse_result`.

## Usage

**Parse** (local files → `parsed/{file_hash}/…`):

Supported inputs: **PDF**, **PNG/JPG/JPEG/WEBP**, **DOCX**, **PPTX** (needs **LibreOffice** `soffice` or `libreoffice` on `PATH`), **EPUB** (needs **MuPDF** `mutool`, e.g. package **mupdf-tools**).

```bash
openkms-cli parse run document.pdf -o ./parsed
openkms-cli parse run ./inputs/ -o ./parsed

# Baidu Cloud (no local VLM; needs OPENKMS_BAIDU_CLOUD_* in .env):
openkms-cli parse run document.pdf --method baidu-doc-parse -o ./parsed
```

**Pipeline** — list names, then run:

```bash
openkms-cli pipeline list
# Index a knowledge base (linked channel documents + linked wiki spaces).
# Set OPENKMS_API_URL and auth in openkms-cli/.env (see openkms_cli/settings.py).
openkms-cli pipeline run --pipeline-name kb-index --knowledge-base-id <KB_UUID> --api-url http://127.0.0.1:8102
```

Wiki content is pulled only for **wiki spaces already linked** to that KB (`GET /api/knowledge-bases/{id}/wiki-spaces`). Re-run the same command after adding or removing links.

```bash
openkms-cli pipeline run --input ./doc.pdf --s3-prefix <prefix>
# Baidu Cloud (no local VLM): stages on BOS presigned file_url, polls Baidu API
openkms-cli pipeline run --pipeline-name baidu-doc-parse --input ./doc.pdf --s3-prefix <prefix>
```

**Wiki** — upsert markdown pages and upload assets (requires API auth: OIDC client credentials or local HTTP Basic, same as pipeline metadata sync):

```bash
openkms-cli wiki put --space-id <uuid> --path guides/onboarding --file ./page.md
openkms-cli wiki sync --space-id <uuid> --dir ./my-wiki-root
openkms-cli wiki upload-file --space-id <uuid> --file ./diagram.png
```

Doc-parse pipelines need S3 credentials in `.env` unless you use **`--skip-upload`** with a local **`--input`** file.

**Pipeline + channel metadata extraction:** If `--extract-metadata` runs and the extraction LLM returns an error (e.g. HTTP 502), the CLI prints a warning and **still exits successfully** after a successful parse so the worker can mark the document completed; use **Extract** in the UI when the model is available.

**Module entry:**

```bash
python -m openkms_cli parse run /tmp/doc.pdf -o /tmp/out
```

## Backend integration

Pass paths and overrides as CLI args (or rely on `.env`). Example:

```python
subprocess.run(
    ["openkms-cli", "parse", "run", str(input_path), "--output", str(output_dir)],
    check=True,
)
```

## Extending the CLI

Add a Typer subapp under `openkms_cli/` and register it in **`app.py`**.
