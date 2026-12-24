# Knowledge Extractor (知识提取)

**Knowledge Extractor** is a Suite App (`/knowledge-extractor`, ontology layer) for turning documents and
articles into ontology **objects, links and property changes**:

1. **Define** — a profile binds one source channel (document or article) to a mapping: which object types and
   properties to extract, how links resolve their endpoints, and which existing **Action types** to propose.
2. **Run** — a run snapshots the profile version and model and processes one or many sources in the background
   (Procrastinate). Each source produces **candidates** with a verbatim quote, deterministic checks and (for
   update actions) the current values before the change.
3. **Review** — reviewers accept, reject or revise candidates. Candidates with a failed check need an explicit
   override with a reason.
4. **Apply / revert** — applying writes accepted candidates through the existing object/link write services and
   Action execution (`ontology_action_log`), and records provenance. Reverting removes what the run created and
   puts back previous values where that is safe.

## What lives where

| | Owner |
|---|---|
| Profile, runs, candidates, evidence, checks, decisions, history, provenance | **Knowledge Extractor** (`knowledge_extractor_*` tables) |
| Object types, link types, Action types | Ontology Manager |
| Documents / articles and their channels | Documents / Articles |
| Model configuration | Channel extraction model or an existing platform model |
| Browsing and editing instances | Object Explorer |

Until **Apply**, nothing in the ontology changes: profiles, runs, candidates and evidence are stored only in the
extractor's own tables. Aligning a candidate to an existing object reads the ontology (key/display match) but does
not write it.

## Mapping

```jsonc
{
  "objects": [
    { "object_type_id": "…", "create": true,
      "properties": { "code": { "from": "text" }, "kind": { "from": "constant", "value": "…" } } }
  ],
  "links": [
    { "link_type_id": "…",
      "source": { "from": "candidate" },
      "target": { "from": "metadata", "field": "party_ids" } }
  ],
  "actions": [
    { "action_type_id": "…",
      "target": { "from": "match", "key_property": "code" },
      "params": { "status": { "from": "text" } } }
  ]
}
```

- Property/parameter sources: `text` (model extracts), `constant`, `metadata` (document/article metadata field),
  `manual` (filled during review).
- Link endpoints: `candidate` (an object candidate of this run), `match` (align an existing object by name/key),
  `metadata` (object labels in document metadata).
- Action target (non-create actions): `match`, `candidate` or `metadata`.
- Dataset-backed object types cannot be created directly (`create` must be false); create/update them through an
  Action.
- A mapped object type with `key_properties` must map every key property; alignment then uses the encoded key.

The model is prompted **per object type and per text segment** with a JSON schema derived from the mapping. It
returns values and verbatim quotes only — never object ids. The server resolves existing objects by key, display
property or search; an ambiguous or missing match stays unresolved with possible matches for the reviewer.

## Checks

Deterministic, server-side, always on:

| Rule | Blocks acceptance |
|---|---|
| `evidence` — quote appears verbatim in the source text (manual candidates without quote excepted) | yes |
| `types` — values match declared property/parameter types | yes |
| `required` — required properties/parameters present | yes |
| `link_endpoints` / `link_target_exists` — endpoints resolve; existing targets exist | yes |
| `alignment` — unkeyed or non-matching object has a target (or may be created) | yes |
| `action_target` / `action_applicable` — target exists; submission criteria hold | yes |
| `conflict` — merged values disagree | yes |
| `orphan_link` — a dependent candidate was rejected | yes |
| `key` — key present / matches an existing object | no (information) |
| `no_change` — update value equals the current value | no (skipped at apply) |

## Apply and revert

- Apply processes accepted candidates in order **objects → actions → links**, each in its own transaction; failed
  candidates stay `accepted` with `apply_error`. A pre-check re-runs checks and refuses a target whose current value
  changed since the run.
- Objects are created through the existing instance write path (hand-created types; id is a generated `__rid`).
  Links go through the existing link write path and graph sync. Actions go through the existing Action execution
  service and are logged in `ontology_action_log`.
- Provenance (`knowledge_extractor_sources`) records the source document/article and quote for created/matched
  objects and links.
- Revert deletes links created by the run, deletes created objects that were not modified afterwards, removes
  provenance rows, and for `object_modify` actions writes back the recorded `before_values` only when the current
  value still equals what the run wrote. Function/webhook actions are reported as not revertible.

## Permissions and provenance

- `knowledge_extractor:read` — open the app, read profiles/runs/candidates/sources
- `knowledge_extractor:configure` — create/update/delete profiles and start runs (also needs channel read)
- `knowledge_extractor:review` — revise/decide candidates, apply/revert (apply/revert also need `ontology:write`
  and write ACL on the types)
- Evidence and candidate rows from sources the caller cannot read are omitted; candidate detail answers 403.
- Decisions record actor id/name and whether the call came from the UI or an API key (`via`); run actors are stored
  on the run and history.

## API and CLI

Routes live under `/api/knowledge-extractor`:

| Method | Path | Purpose |
|---|---|---|
| GET/POST | `/profiles` | List / create |
| GET/PUT/DELETE | `/profiles/{id}` | Read / save (bumps version) / delete (runs kept) |
| GET/POST | `/profiles/{id}/runs` | List runs / start a run (`{mode:"all"}` or `{mode:"selected", source_ids}`) |
| GET | `/runs/{id}` | Run detail (items readable to the caller) |
| POST | `/runs/{id}/apply` · `/runs/{id}/revert` | Apply / revert |
| GET/POST | `/runs/{id}/candidates` | List (filters: status, kind, has_issue, run item, source) / add a manual candidate |
| GET/PUT | `/candidates/{id}` | Detail / revise values, endpoints or action target (re-runs checks) |
| POST | `/candidates/{id}/decision` | Accept or reject (`override` + reason when checks failed) |
| GET | `/sources` | Provenance of an object or link |

The `openkms-skill` CLI group is `knowledge-extractor` (profiles, run, runs, candidates, sources); see
`openkms-skill/references/REFERENCE.md`.

## Not in this version

Automatic triggering on parse/save, multiple source channels per profile, rule learning from corrections,
automatic high-confidence apply, discovery of new object/link types from the corpus, LLM quality judging (golden
sets), and writing from articles at edit time.
