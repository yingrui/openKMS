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

Foundation first. An area may import the areas above it in this table and no others:

| Area | Owns | Foundation it may sit on |
|---|---|---|
| `platform` | Cross-cutting mechanisms with no domain knowledge: boundaries, storage, credentials and their encryption, audit, feature toggles, internal service auth, project files, chunked upload, CLI subprocess, heartbeat, the OpenAI-compatible client, the Neo4j driver | — (imports no other area) |
| `identity` | Who may do what: users, ACL, permissions, browser sessions, local JWT | `platform` |
| `catalog` | The **Catalog** product's data plane: datasets and their rows, the SQL over them, semantic models and metrics, row policy, quality rules, metric rules | `platform`, `identity` |
| `connectors` | External sources and their sync: connector kinds, connection tests, sync runs, schedules | `platform`, `identity`, `catalog` |
| `insights` | Running a story's findings against their sources | `catalog` |
| `object_graph` | The graph itself: Cypher helpers, object queries, the Neo4j object store, search queries and filters | `platform`, `catalog` |
| `object_explorer` | **Object Explorer**: saved explorations, object visibility, natural-language → Cypher | `identity`, `catalog`, `object_graph` |
| `knowledge_map` | The knowledge-map overview: designer sessions, rendered HTML, the A2UI surface | `platform`, `runtime` |
| `ontology_manager` | **Ontology Manager**: object and link types, Functions, Action types, groups, the logic runtime | `platform`, `identity`, `object_graph`, `runtime` |
| `content` | The authored corpus: documents, articles, wiki, glossary, knowledge bases, channels, media, comments | `platform`, `identity`, `workforce` |
| `workspace` | Work a person owns and comes back to: evaluations, global search, schedules | `platform`, `identity`, `content`, `connectors`, `ontology_manager`, `runtime` |
| `runtime` | Where work actually executes: jobs, agents, deep agents, kubernetes, chamber, projects | `platform`, `identity`, `content`, `connectors`, `workspace` |
| `workforce` | The agent fleet as a product: agent config, its credentials, usage, feedback, issues, skill packaging | — (imports no other area) |

`platform` and `workforce` bottom out on purpose: an area that imports nothing can be used by anyone, which is what
a foundation and a leaf product respectively need.

**An area is named after the product it serves, not after the layer it happens to live in.** Two renames made that
true. There is no `data/`: the same code would have had to serve Catalog's datasets, Insights' stories and eight API
surfaces' connectors at once, and "data" answered "where does this live?" for none of them. And there is no
`ontology/`: it held three products — the graph primitives (`object_graph`), the Manager's schema and logic
(`ontology_manager`), and the knowledge-map overview (`knowledge_map`) — plus Explorer's `text_to_cypher`. Both are
now split by product, which is why the frontend's `pages/<product>/` and these names line up.

**Inside an area the granule is the subpackage, not the module.** A cycle between two subpackages of one area is
usually a caller and its helper and is not a design error; the same edge between two areas always is. That is the
question `check_import_cycles.py` asks.

### Where it stands today

Stated as facts, because a layout page that only describes the target is how the last one drifted. Each item names
the **cause**, not a count — so the list shrinks when the cause moves, and does not need re-counting meanwhile.

- **The old `data/` was three products in one directory, and is now three areas.** Its datasets/SQL/semantic-model/
  policy/quality/rule modules are Catalog's data plane (`catalog/`); the connector kinds and sync runs serve
  Connectors and eight API surfaces (`connectors/`); running a story's findings is Insights (`insights/`). The
  Neo4j driver was cross-cutting (it only needs `models.data_source` and the credential decryptor) and moved to
  `platform/`. `connectors → catalog` is the only edge between the three, which is the right direction: a connector
  writes into datasets, a dataset knows nothing about connectors.
- **`catalog` does not import `ontology`.** It used to: it reached for `ontology.dataset_tables` (reading the
  PostgreSQL tables behind a dataset), `ontology.property_types` (native column types → the canonical set) and
  `ontology.neo4j_async` (the driver). All three are data-plane concerns — a table reader, a type adapter, a driver —
  so they moved into `catalog/`, and the metric rules moved with them (`ontology/rules/` → `catalog/rules/`; they are
  the Catalog feature, which the frontend and the permissions already said by living under `pages/catalog/rules/` and
  taking `data:read`). What remains is one direction only: `ontology → catalog`, when an object type reads its dataset.
- **`ontology`, `runtime` and `workspace` form a three-way loop.** `ontology → runtime` (the Kubernetes service proxy
  in `external_calls`, the agent helpers in `knowledge_map`), `runtime → workspace` (job visibility asks whether the
  caller may read the evaluation behind a run), `workspace → ontology` (evaluation runs execute Functions). No pair of
  these is a two-way cycle, which is why `check_import_cycles.py` reports zero for them.
- **`content` imports `workforce`.** An agent's configuration is a product object; content should receive the
  resolved config, not read the fleet's tables.
- **Inside `catalog/` the subpackages still import each other** (`datasets ⇄ sql ⇄ semantic`, `datasets ⇄ policy`).
  A cycle between subpackages of one area is a caller and its helper, not a design error — see the granule note above —
  so this is left as is rather than "fixed" into `core/` and `query/`, which would name layers instead of subjects.

`check_import_cycles.py` reports the pairs it can see and carries a baseline for what exists. Note its limit: it
detects **two-area** cycles only, so the `ontology → runtime → workspace → ontology` loop is real but invisible to
it — the honest statement is "the foundation order above is the target, not a measurement".

## Frontend: `pages/`

One product surface per directory, named after the surface: `documents/`, `catalog/` (with `catalog/model/` and
`catalog/rules/`), `insights/`, `ontology-manager/`, `domain-services/`, `workforce/`, …

| What | Owns | May import |
|---|---|---|
| `pages/<surface>/` | One route's screens and the components only it uses | `pages/shared/`, `components/`, `styles/`, `data/`, `hooks/`, `contexts/`, `config/` |
| `pages/shared/` | Primitives every surface needs and none should own: the entity-view shell, row editors, relative-age formatting | everything below it — but **not** a product surface |
| `components/` | UI reused across routes, grouped by capability (layout shell, markdown, graphs, pickers) | `styles/`, `data/`, `hooks/`, `contexts/` |
| `styles/` | The design system, and **any stylesheet used by two or more surfaces** | — |

**A surface never imports another surface.** That single rule is what the directory split bought, and it is enforced in
only one of the two ways it can be broken: `check-shared-styles.sh` now fails a surface that imports another surface's
**stylesheet** (it did not before — the pattern required `[A-Za-z]+\.scss`, so a hyphenated sheet was invisible). A
surface importing another surface's **module** has no gate at all, which is why the deviations below can persist
unnoticed.

### Where it stands today

- **`pages/shared/` no longer depends on any surface.** This used to be the clearest inversion — the layer
  everything else depends on reaching into `pages/catalog/` for `dateRange` and `model/modelRowPolicy`. Both were
  resolved by asking which side owned the thing: `dateRange` is a pure rule three surfaces share (it moved to
  `shared/`), while `ResourceRowEditor` had exactly two consumers, both in `catalog/model/`, so it moved *down* into
  the surface that uses it. The rule is not "shared must be empty" — it is "shared holds what several surfaces need,
  and a surface keeps what only it needs".
- **One surface pair still imports each other.** `ontology ⇄ ontology-manager` is the only remaining cycle; the rest
  of the list below is one-way, which a rename or a small move can resolve when someone needs to touch it:

  | Edge | What it is | Why it is still there |
  |---|---|---|
  | `ontology ⇄ ontology-manager` | `ontology/` builds pages out of Manager pieces (the create wizard, the naming rule) and Manager embeds Explorer's instance browser (`<ObjectTypeDetail embedded />`) | the instance browser is genuinely shared UI; the wizard and naming rule are Manager's, and Explorer should receive them rather than reach for them |
  | `catalog → insights` | the data grid and Playground save a result as a story finding | one-way (`insights` no longer imports `catalog`), but the finding cluster (dialog, draft, renderers — used by both) is `components/` material |
  | `workforce → operations`, `console → chamber`, `ontology-manager → function-editor` | a surface linking to a screen another surface owns | one-way and small; a link is not a dependency worth moving a module for |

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

**Path-keyed allowlists are the recurring tax.** The `noqa` allowlist in `check.sh`, the page-line allowlist in
`check-shared-styles.sh`, `ds-controls-baseline.txt`, `undefined-classes-baseline.txt`, `font-size-rem-baseline.txt`
and the import-cycle baseline all had to follow the moves. A rename must not cost a waiver, and must not earn one:
when one of these lists changes, the **count in it** is the thing to look at.

## Verification

- `cd backend && ./check.sh` — ruff, no suppressions, `check_api_doc.py`, `check_import_cycles.py`,
  `check_doc_paths.py`, `check_module_paths.py`, `check_migration_drift.py`, pytest.
- `cd frontend && npm run check` — typecheck, app-layout, app-modules, styles (cross-surface stylesheet imports,
  i18n keys, undefined classes, panel tables, request bodies, page chrome, button sizes), lint, vitest, build.
- `mkdocs build --strict` where a doc names a moved path.
- `scripts/check_doc_paths.py` catches a `backend/…` or `frontend/…` path that no longer exists — it does **not**
  catch a count or a claim that stopped being true, which is why this page states neither.
