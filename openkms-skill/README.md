# openkms-skill

Thin CLI + Python package that lets [OpenCode](https://opencode.ai/docs/skills), [Claude Code](https://claude.com/claude-code), [Pi](https://pi.dev/docs/latest/skills), or any LLM agent talk to an **openKMS** deployment over its public HTTP API. One personal API key in `config.yml`, every command JSON-prints the raw response so the agent can chain calls.

- **Install:** `./install.sh` (auto-detects OpenCode, Claude Code, and/or Pi; copies runtime files only — same set as `package.sh`). Re-running upgrades the tree but **preserves your `config.yml`**.
- **Package for openKMS Agents:** `./package.sh --version 1.0.0` → `dist/openkms-1.0.0.zip` (upload on **Agents → Skills**).
- **Configure:** copy `config.yml.example` → `config.yml`, fill in `api_base_url` and `api_key`. Create keys in **openKMS → Settings → API keys** (`okms.{uuid}.{secret}`, shown once).
- **Agent-facing instructions:** [`SKILL.md`](SKILL.md) — short entry + progressive disclosure into [`references/`](references/). **All access must use `python scripts/cli.py …` only** (no ad-hoc `curl` or custom HTTP).
- **Research reports:** pull data via the CLI, then write Reveal.js + Plotly HTML (recommended). Adapt business-style decks in [`assets/report-examples/`](assets/report-examples/) (`market-overview`, `risk-breakdown`); use `openkms-product.html` only when explaining the platform. See [`references/research-report.md`](references/research-report.md).

## Capabilities at a glance

The skill covers **read + write** for every major resource. Top-level groups:

| Group | Read | Write |
|---|---|---|
| `ping` | identity / API-key smoke test | — |
| `search` | global cross-resource (documents/articles/wiki/KB) | — |
| `documents` | `list`, `get`, `markdown`, **`relationships list`**, versions | `upload`, `put-markdown`, `put-metadata`, `export`, versions create/restore, lifecycle, relationships |
| `workforce agents ask` | one question as the agent (needs the agent's own credential) |
| `articles` | `list`, `get`, `markdown`, reviews, relationships | `create`, `update`, `from-url`, review run, relationships |
| `wiki` | `list-pages`, `get-page`, semantic-matches, files list | `put-page`, files delete |
| `wiki-spaces` | `list`, `get`, documents list | `create`, `update`, `semantic-index`, documents link/unlink |
| `document-channels` / `article-channels` | `list` | `create`, `update` (article: review fields) |
| `pipelines` | `list` | — |
| `knowledge-bases` | `list`, `get`, `search`, `ask`, wiki-spaces list, `faqs list` | `index`, wiki-spaces link/unlink/reindex, `faqs create`/`polish` |
| `glossaries` | list/get/export/terms | CRUD, import, suggest |
| `knowledge-map` | nodes tree, resource-links list | nodes CRUD, resource-links put/delete |
| `data-sources` | `list`, `get` | `create`, `test` |
| `datasets` | `list`, `get`, `rows`, `metadata`, `profile`, `schema-history`, `joins list`, `quality list` | `create`, `update`, `column-description` (description + time period), `joins add/delete` (1:1 via `--from-unique`), `quality add/update/run/delete`, `ingest`, `file-create` + versions |
| `metrics` | `list`, `compute`, `runs` | `add` (additivity, filters, time dimension), `delete` |
| `semantic-models` | `get`, `list`, `export`, `fields list`, `query` | `add`, `import`, `delete`, `fields add/delete` |
| `explorations` | `list`, `get` | `add`, `update`, `delete` — saved object sets (conditions + layout) |
| `exploration-layouts` | `get` | `set` (personal, or global with `ontology:write`) |
| `knowledge-extractor` | `profiles list/get`, `runs list/get`, `candidates list/get`, `sources` | `profiles create/update/delete`, `run`, `runs apply/revert`, `candidates revise/decide` — extraction into objects/links/actions with review |
| `metric-rules` | `list`, `get`, `evaluate`, `evaluate-all`, `events` | `add`, `update`, `delete` — reconciliation (指标勾稽): threshold or identity |
| `metric-events` | `list`, `summary` | `patch` (resolve / dismiss / reopen / assign) |
| `connectors` | `kinds`, `list`, `get` | create/update, sync, provision-dataset, probe, search |
| `jobs` | `list`, `get` | `retry` |
| `comments` | `list` | create/reply/update/delete |
| `media-channels` / `media` | list/get | create/update/delete, upload, generate, patch |
| `ontology` | cypher, text-to-cypher, answer, ask | — *(read-only sandbox)* |
| `ontology objects` | list/get/instances | type/instance CRUD, sync-neo4j* |
| `ontology links` | list/get/instances | type/instance CRUD, sync-neo4j* |
| `ontology functions` | list/get/executions | create, save-version, validate, publish, execute* |
| `ontology action-types` | list/get/logs | create, update, delete, execute |
| `ontology groups` | list/get | create, update |
| `evaluations` / `evaluations runs` | list/get/compare | create/update/run/items |
| `chamber` | `list`, `get` | `create`, `patch`, `publish`, `delete` (hosted Kubernetes Services) |
| `kubernetes` | clusters list/get, namespaces, deployments, pods, services, logs | `apply`, `delete` (allowlisted kinds; kubeconfig never downloaded) |

> **Mutation safety.** Every **write** subcommand (channels, `documents upload`, **`documents lifecycle patch`**, **`documents relationships create|delete`**, `articles create`/`update`/`from-url`, **`articles relationships create|delete`**, `wiki put-page`, **`wiki files delete`**, `wiki-spaces documents link|unlink`, **`knowledge-bases index`**, **`knowledge-bases wiki-spaces reindex`**, **`knowledge-bases faqs`**, **`glossaries`** and **`glossaries terms`**, **`knowledge-map`** nodes and resource-links, evaluation `create`/`update`/`run` and **`evaluations items` add/update/delete**, **`knowledge-extractor`** profiles/run/revise/decide/apply/revert, and ontology objects/links) uses the same gate: `--yes`/`-y`, `--dry-run`, interactive `Proceed?`, or **exit 2 on non-TTY without `--yes`** so agents opt in deliberately.

## Quick examples

All commands print raw JSON to stdout. Pipe through `jq` or parse with `json.loads`.

### 1. Smoke test

```bash
python scripts/cli.py ping
# → { "id": "...", "email": "...", "username": "...", "permissions": ["all"] }
```

### 2. Global search → fetch markdown

Discover by title across all resource types, then pull one article's body to a file.

```bash
python scripts/cli.py search --q "重疾" --types articles,documents --limit 10

python scripts/cli.py articles markdown \
  --id 56d19db5-99b1-4a6e-b82d-502fcddfb06b \
  --out /tmp/compare.md
```

### 3. KB semantic search + grounded Q&A

`kb search` returns raw chunks + FAQ matches with confidence scores. `kb ask` proxies to the QA agent and returns a grounded answer with citations.

```bash
python scripts/cli.py knowledge-bases search \
  --id <kb_id> --q "甲状腺结节核保" --limit 5

python scripts/cli.py knowledge-bases ask \
  --id <kb_id> --question "重疾险等待期一般是多久？"
```

### 4. Ontology graph (NL → Cypher → answer)

```bash
# convenience: 3-call chain (text-to-cypher → run → summarize)
python scripts/cli.py ontology ask \
  --question "哪些重疾产品覆盖原位癌？"

# or hand-write Cypher
python scripts/cli.py ontology cypher \
  --query "MATCH (p:Product)-[:COVERS]->(d:Disease {name:'原位癌'}) RETURN p.name"
```

### 5. Wiki upsert (read → write loop)

```bash
# read first
python scripts/cli.py wiki list-pages --space-id <space_id> --limit 50
python scripts/cli.py wiki get-page --space-id <space_id> --path notes/onboarding

# then upsert
python scripts/cli.py wiki put-page \
  --space-id <space_id> \
  --path sops/sop-1092 \
  --title "SOP-1092 重疾理赔申请材料清单" \
  --file ./sop-1092.md \
  --yes
```

### 6. Compare two evaluation runs

```bash
python scripts/cli.py evaluations runs compare \
  --evaluation-id <eval> --run-a <runA> --run-b <runB>
```

### 7. Tight-loop discovery + fetch (shell)

```bash
# pull markdown for every article whose title matches a regex
python scripts/cli.py articles list --channel-id <ch> --limit 200 \
  | jq -r '.items[] | select(.name | test("乳腺癌")) | .id' \
  | while read id; do
      python scripts/cli.py articles markdown --id "$id" --out "./$id.md"
    done
```

## What's new (vs prior version)

Previously the skill was mostly write-only (`upload`, `create`, `put-page`). This refactor adds the read paths needed for an agent to **discover → fetch → reason → write**:

| Area | Before | Now |
|---|---|---|
| Global search | (none) | `search` (cross-resource by title) |
| Documents | `upload` only | `+ list / get / markdown` |
| Articles | `create` / `from-url` only | `+ list / get / markdown` |
| Wiki | `put-page` only | `+ list-pages / get-page` |
| KB | (none) | `list / get / search / ask` |
| Ontology | (none) | `cypher / text-to-cypher / answer / ask` |
| Eval runs | datasets only | `+ list / get / compare` |

Structural changes:
- Old 600-line `cli.py` → 42-line dispatcher + `scripts/openkms/` package (`client.py`, `config.py`, `_io.py`, `commands/*.py`). Adding a new command now means adding one file under `commands/`.
- `install.sh` supports `--target opencode|claude-code|pi|all|auto` and `--dest <path>`; auto-mode picks runtimes that exist on the machine (`~/.pi` → Pi). Existing `config.yml` at any destination is preserved on re-install.
- New `tests/` suite under `pytest` against an `httpx` mock transport (`pip install -r dev-requirements.txt`, then `pytest -v`), plus an end-to-end smoke runner (`tests/run_cli.sh`) that hits a real openKMS.

## Development

### Unit tests (offline, no openKMS needed)

`tests/test_*.py` use `httpx.MockTransport`, so they don't talk to any backend.

```bash
pip install -r requirements.txt -r dev-requirements.txt
pytest -v
```

### End-to-end smoke (real openKMS)

`tests/run_cli.sh` runs 21 read-path commands through `python scripts/cli.py …`:

 ping → search → documents/articles/wiki → KB list/search/ask → ontology cypher/text-to-cypher/ask → eval datasets

The script chains ids: the first `id` from each `list` feeds the next `get` or `markdown`. Run it end-to-end, or copy
single lines to your shell.

Pre-reqs: a working `config.yml` (`api_base_url` + `api_key`) and `jq` on `PATH`.

```bash
bash tests/run_cli.sh
```

Edit the `Q_*` variables at the top of the script to change the search query, the KB question, the Cypher, etc. A failing step doesn't abort the rest (`set +e`), so you get a full pass over every endpoint in one go. The Python equivalent is at `tests/smoke.py` if you'd rather drive it from Python (same coverage, also writes a per-step report to `/tmp/openkms_smoke/`).

### Layout

```
openkms-skill/
  SKILL.md                 # short entry: iron rules + routing (agentskills.io core)
  README.md                # developer install / packaging
  requirements.txt
  config.yml.example
  references/
    setup.md               # install / config / project vs standalone
    pitfalls.md            # discovery, jobs, domain gotchas
    commands-content.md    # search / docs / wiki / KB / eval …
    commands-ontology.md   # objects / links / FoO / actions
    commands-ops.md        # connectors / jobs / Chamber / k8s
    commands-workforce.md  # workforce agents: fleet, service state, usage, the problem queue
    workflows.md           # recipes A–I
    research-report.md     # research → Reveal + Plotly static HTML
    functions-authoring.md # Function source (mandatory before --source-code-file)
    actions-authoring.md   # Action types (mandatory before action-types writes)
    app-builder.md         # Chamber apps (bindings.k8s)
    kubernetes.md          # apply / register-app / dev-sync
    REFERENCE.md           # CLI ↔ HTTP (operators / review — not for agents to reimplement)
  scripts/
    cli.py                 # dispatcher
    openkms/               # httpx client + command modules
  assets/
    report-examples/       # Reveal + Plotly sample decks (adapt, not a schema)
  tests/                   # pytest (not required in Agents zip)
  install.sh / package.sh
```

See [`SKILL.md`](SKILL.md) for the routing table; open the matching `references/*.md` on demand.
