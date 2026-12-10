# Package layout: which area owns what, and which way dependencies point

**Status:** the split is done (2026-11). This page states the rule it left behind — what each area owns and which
direction an import may go. **It carries no counts on purpose:** every number in the first version of this page had
drifted within a week, while the ownership questions had not changed. A count also invites the reader to "fix" the
number instead of asking whether the file is in the right area.

## The rule

Two questions answer every "where does this live":

1. **Who owns it?** One area, named after the **subject**, not the layer. If two areas could plausibly claim a
   file, it belongs to the lower one when it carries no domain knowledge, and it is a design question — not a
   directory question — when it does.
2. **Which way may the import point?** Toward the foundation only. An edge upward means the lower area is reaching
   for something it should either own itself or not know about.

`services/` and `pages/` are the same question at two altitudes: an area is a **responsibility** in the backend and
a **product surface** in the frontend.

**`services/` never imports `app.api`.** The dependency is one-way (`app.api → services → models`); a service that
reaches back for an API helper couples a rule run to FastAPI's routing layer. The shape that replaces it: the API
layer turns a request into `(payload, sub)` once, and the service answers **a verdict as a value** —
`can_read_model` returns `("ok" | "missing" | "forbidden", reason)` — which the route converts into 404/403 and a
batch job converts into "unknown + why" for that one item. A rule run composes many reads and must not abort because
one of them was denied.

**A batch reports "unknown", it does not fail whole.** `evaluate_rules_for_subject` visits every active rule; a gate
that denies one of them (model sharing, a data-resource grant, a scope that cannot pick a resource) becomes
`EvalResult(status="unknown", reason=...)`, alongside `ConditionError → "skipped"`. Otherwise "which of my metrics are
off" answers with a single 403 and hides every rule the caller *can* read. `tests/test_rules_batch_denial.py` pins
this.

## Backend: `app/services/`

Foundation first. An area may import the areas above it and no others. Read the table top-down: every row's
dependencies are already above it.

| Depth | Area | Owns |
|---|---|---|
| 0 | `chamber` | **Chamber** (`pages/chamber`): app registry, published versions, cluster bindings |
| 0 | `platform` | Cross-cutting mechanisms with no domain knowledge: boundaries, storage, credentials and their encryption, audit, feature toggles, dataset naming, chunked upload, the OpenAI-compatible client, the Neo4j driver, the heartbeat machinery |
| 0 | `workforce` | **Workforce**: the agent fleet as a product — agent config, its credentials, usage, feedback, issues, skill packaging |
| 1 | `identity` | Who may do what: users, ACL, permissions, browser sessions, local JWT |
| 2 | `articles` | **Articles** (`pages/articles`) |
| 2 | `catalog` | **Catalog** (`pages/catalog`): datasets and their rows, the SQL over them, semantic models and metrics, row policy, quality rules, metric rules |
| 2 | `channels` | The channel tree the content apps browse by (shared by documents, articles, media) |
| 2 | `glossaries` | **Glossaries** (`pages/glossaries`) |
| 2 | `kubernetes` | Cluster access and resource naming |
| 2 | `media` | **Media** (`pages/media`) |
| 2 | `wiki_spaces` | **Wiki Spaces** (`pages/wiki-spaces`): pages, indexing, vault import |
| 3 | `connectors` | **Connectors**: connector kinds, connection tests, sync runs |
| 3 | `data_insights` | **Data Insights** (`pages/data-insights`): running a story's findings against their sources |
| 3 | `documents` | **Documents** (`pages/documents`): upload, pipeline, metadata extraction |
| 3 | `models` | **Models** (`pages/models`): providers and model registry |
| 3 | `ontology_manager` | **Ontology Manager** (`pages/ontology-manager`): object and link types, Actions, the graph itself (Cypher, object queries, the Neo4j object store, search), the ID/limit constants the ontology apps share |
| 3 | `projects` | **Agent Projects**: what other areas need from a project — its **workspace on disk** (paths, scaffolding, `AGENTS.md` / `MEMORY.md` / lessons) and its **deploy-secret payloads**. The project *record* (CRUD, `settings`, ownership, delete cascade) is in `api/projects.py` |
| 4 | `agent` | The agent runtime shared by every conversational surface: sessions, prompts, tool loop, transcripts |
| 4 | `domain_services` | **Domain Services** (`pages/domain-services`): calling a registered external service, the Action webhook that delivers a change to its owner, and which services a Function's source calls |
| 4 | `knowledge_bases` | **Knowledge Bases** (`pages/knowledge-bases`): the corpus, its QA agent proxy, retrieval |
| 4 | `object_explorer` | **Object Explorer** (`pages/object-explorer`): saved explorations, object visibility, natural-language → Cypher |
| 5 | `comments` | **Comments**: threads on documents, articles, wiki pages and knowledge bases |
| 5 | `deep_agents` | The Deep Agents runtime: factory, checkpoints, sandbox, skills, git |
| 5 | `function_editor` | **Function Editor** (`pages/function-editor`): the Function registry, the logic-flow runtime, execution |
| 5 | `knowledge_map` | **Knowledge Map** (`pages/knowledge-map`): designer sessions, rendered HTML, the A2UI surface |
| 6 | `evaluations` | **Evaluations** (`pages/evaluations`): datasets, runs, scoring |
| 6 | `schedules` | **Job runs** (`pages/job-runs`): scheduled triggers and their slots |

`platform`, `chamber` and `workforce` bottom out on purpose: an area that imports nothing can be used by anyone,
which is what a foundation and a leaf product respectively need.

**One level, named after the app.** `appModules.ts` gives every app a `layer` (`data` / `ontology` /
`application`) so the rail can draw its dividers, but **`services/` has no layer directories** — `catalog/`,
`ontology_manager/`, `function_editor/` and the rest sit beside each other, exactly as `pages/<app>/` does. The
layers existed on this side for a while (`data/`, `ontology/`, `content/`, `workspace/`, `runtime/`) and were
removed: the frontend never had them, so "which app is this?" was answered by a field on one side and a directory on
the other, and the two disagreed the moment an app changed layer.

**An area is named after the app it serves, not after the layer it happens to live in.** That is why there is no
`object_graph/`: the graph primitives (Cypher, object queries, the Neo4j store, search) are the Object Manager's
model, and when they were given their own layer-named directory they became a thing neither product owned. They live
in `ontology_manager/` and Explorer imports them downward.

**Inside an area the granule is the subpackage, not the module.** A cycle between two subpackages of one area is
usually a caller and its helper and is not a design error; the same edge between two areas always is. That is the
question `check_import_cycles.py` asks.

### Where it stands today

Stated as facts, because a layout page that only describes the target is how the last one drifted. Each item names
the **cause**, not a count — so the list shrinks when the cause moves, and does not need re-counting meanwhile.

- **The area graph is acyclic.** `check_import_cycles.py` reports zero two-area cycles, and it has no baseline left
  to hide one: no pair of areas imports both ways. That is not the same as "no loops": the check cannot see a cycle
  through three or more areas, so a topological sort is the honest test. It currently succeeds, and the depths in the
  table above are what it produces — not a hand-written ordering.
- **`catalog` does not import `ontology_manager`.** It used to: it reached for `ontology.dataset_tables` (reading the
  PostgreSQL tables behind a dataset), `ontology.property_types` (native column types → the canonical set) and
  `ontology.neo4j_async` (the driver). All three are data-plane concerns — a table reader, a type adapter, a driver —
  so they moved into `catalog/`, and the metric rules moved with them (`ontology/rules/` → `catalog/rules/`;
  they are the Catalog feature, which the frontend and the permissions already said by living under
  `pages/catalog/rules/` and taking `data:read`). What remains is one direction only: `ontology_manager → catalog`,
  when an object type reads its dataset.
- **`knowledge_bases` imports `workforce`.** An agent's configuration is a product object; Knowledge Bases should
  receive the resolved config, not read the fleet's tables. This is the one edge left that points upward at a leaf
  product, and it is why `workforce` is listed at depth 0 with `knowledge_bases` at 4 rather than the other way
  round. Fixing it means resolving the QA agent's config at the API boundary.
- **Inside `catalog/` the subpackages still import each other** (`datasets ⇄ sql`, `datasets ⇄ policy`,
  `policy ⇄ sql`, `semantic ⇄ sql`). A cycle between subpackages of one area is a caller and its helper, not a
  design error — see the granule note above — so this is left as is rather than "fixed" into `core/` and `query/`,
  which would name layers instead of subjects.

`check-import-cycles` answers the pair question only. `backend/scripts/check_area_names.py` answers the other half:
it holds the table of **app id → `pages/` directory → `services/` area**, and fails when one side is renamed and the
other is not. It runs from both gates, so a change confined to `frontend/` still sees `services/` and vice versa.


## Frontend: `pages/`

One product surface per directory, named after the app: `documents/`, `catalog/` (with `catalog/model/` and
`catalog/rules/`), `data-insights/`, `ontology-manager/`, `domain-services/`, `job-runs/`, …

| What | Owns | May import |
|---|---|---|
| `pages/<surface>/` | One route's screens and the components only it uses | `pages/shared/`, `components/`, `styles/`, `data/`, `hooks/`, `contexts/`, `config/` |
| `pages/shared/` | Primitives every surface needs and none should own: the entity-view shell, row editors, relative-age formatting | everything below it — but **not** a product surface |
| `components/` | UI reused across routes, grouped by capability (layout shell, markdown, graphs, pickers) | `styles/`, `data/`, `hooks/`, `contexts/` |
| `styles/` | The design system, and **any stylesheet used by two or more surfaces** | — |

**A surface never imports another surface.** That single rule is what the directory split bought, and both ways it can
be broken now have a gate: `check-shared-styles.sh` fails a surface importing another surface's **stylesheet**, and
`check-surface-imports.py` fails a surface (or the `pages/` root, `pages/shared/`, or `components/`) importing another
surface's **module**. The module gate carries a baseline of the edges that existed when it was written; that list may
only shrink.

### Where it stands today

- **`pages/shared/` no longer depends on any surface.** This used to be the clearest inversion — the layer
  everything else depends on reaching into `pages/catalog/` for `dateRange` and `model/modelRowPolicy`. Both were
  resolved by asking which side owned the thing: `dateRange` is a pure rule three surfaces share (it moved to
  `shared/`), while `ResourceRowEditor` had exactly two consumers, both in `catalog/model/`, so it moved *down* into
  the surface that uses it. The rule is not "shared must be empty" — it is "shared holds what several surfaces need,
  and a surface keeps what only it needs".
- **No surface pair imports both ways.** The four remaining cross-surface edges are one-way, and none is a link
  dressed up as an import — that would not be caught, since a `to="/…"` string is not a dependency:

  | Edge | What it is | What would remove it |
  |---|---|---|
  | `catalog → data-insights` | the "save this result as a story finding" cluster (dialog, draft) — the data grid and the Playground both produce a finding, and the story pages also consume one | move the cluster to `components/`: it is UI two surfaces render, not a value only one needs |
  | `ontology-manager → function-editor` | the Functions list reuses the Function Editor's list hook | the hook is a request-and-paginate helper; `pages/shared/` if a third surface wants it |
  | `workforce → operations` | the workforce route table mounts the Operations screens (Issues / Usage) under its own path | genuine nesting: the screens belong to Workforce's route tree, so the directory is what is wrong, not the import |
  | `console → chamber` | one dialog reading another surface's registration defaults | the defaults are plain values; `registerDefaults` is `pages/shared/` material |

The target is the table above; these are the named deviations from it, not a licence to add more.


## What is out of scope on purpose

- **`api/`** — one module per resource. Its shape already answers "where does this live", and grouping it again
  would rebuild the layer-name problem.
- **`models/` and `schemas/`** — flat by design; a schema may not import a service, which is the one rule they need
  and `app/lifecycle.py` exists to honour it.
- **`components/`, `data/`, `styles/`** in the frontend — already organised by capability. A page-level split of
  shared components would push each one into whichever surface needed it first.
- **`platform/` stays flat** even though it has a few subpackages. Grouping independent leaves again produces a
  directory tree describing a list.

## How the moves were made, and the traps worth keeping

One area per commit, bottom-up, so each diff's direction is provably downward. Every commit ran the full gate.

The rewrites were scripted, and the script is where the cost was. Every trap below was found by running it, not by
reading a plan:

| Trap | What it looked like |
|---|---|
| A specifier has **four** forms | static `from '…'`, dynamic `import('…')`, `vi.mock('…')`, and a **bare argument** (`vi.importActual('…')`). Matching two rewrote a mock without the module it mocked. |
| Python has a **fifth** | `from app.services import audit as m` — a dotted rewrite misses it, and only the test suite noticed. |
| **Sass is not TypeScript** | A moved `.scss`'s `@use '../../styles/…'` breaks exactly like an import. Typecheck passed; the **build** failed. |
| `Path('X.modals').with_suffix('.tsx')` | yields **`X.tsx`** — `.modals` looks like an extension. Appending is the only safe form. |
| `str(Path('./x.tsx').with_suffix(''))` | drops the leading `./`, turning a relative specifier into a bare one. |
| Two passes | double-applied. Resolve every specifier from the file's **old** location and re-relativise — one pass, no category to forget. |
| An **app id** is not just a path | It is a React key, a sort tie-break *and* the name of an i18n key (`labelKey` / `taglineKey`), reached as `t(mod.labelKey)` — a variable, so the literal-key scan never saw it. Deleting `appTaglineCatalog` from the locale left **every gate green** (verified by doing it); `check-i18n-keys.py` now reads `appModules.ts` for this, and `check_area_names.py` fails when an id and its directories disagree. |

**Path-keyed allowlists are the recurring tax.** The `noqa` allowlist in `check.sh`, the page-line allowlist in
`check-shared-styles.sh`, `ds-controls-baseline.txt`, `undefined-classes-baseline.txt`, `font-size-rem-baseline.txt`
and the import-cycle baseline all had to follow the moves. A rename must not cost a waiver, and must not earn one:
when one of these lists changes, the **count in it** is the thing to look at.

## Verification

- `cd backend && ./check.sh` — ruff, no suppressions, `check_api_doc.py`, `check_import_cycles.py`,
  `check_doc_paths.py`, `check_module_paths.py`, `check_area_names.py`, `check_migration_drift.py`, pytest.
- `cd frontend && npm run check` — typecheck, app-layout, app-modules (which also runs `check_area_names.py`),
  styles (cross-surface stylesheet imports, app label keys, i18n keys, undefined classes, panel tables, request
  bodies, page chrome, button sizes), lint, vitest, build.
- `mkdocs build --strict` where a doc names a moved path.
- `scripts/check_doc_paths.py` catches a `backend/…` or `frontend/…` path that no longer exists — it does **not**
  catch a count or a claim that stopped being true, which is why this page states neither.
