# Functionalities

Per-feature reference, split by topic under `docs/features/`. The table below is the authoritative routing index — start here.

## Per feature

| Page | Covers |
|---|---|
| [Documents](features/documents.md) | Document channels, upload, parsing pipeline (PaddleOCR-VL, Baidu Cloud), `openkms-cli` |
| [Articles](features/articles.md) | Article channels, CRUD, relationships, lifecycle, attachments, bulk import |
| [Media library](features/media.md) | Media channels, image/video assets, metadata, upload, Zhipu AI generation ( **`media`** toggle, default off) |
| [Comments](features/comments.md) | User comments and 0–5 ratings on articles, documents, KBs, wiki spaces, agent projects |
| [Knowledge bases](features/knowledge-bases.md) | KB CRUD, FAQs, chunks, semantic search, QA proxy, kb-index |
| [Workforce agents](features/workforce.md) | Workforce agents (数字员工): instructions/model/skills/policy per service, knowledge-source bindings, read-only service credentials, `POST /api/workforce/agents/{id}/ask` |
| [Wiki spaces](features/wiki-spaces.md) | Wiki content (path-addressed pages, files, vault), import, graph view |
| [Evaluation](features/evaluation.md) | Evaluations, items, runs, compare (experimental toggle; quality-improvement workflows still evolving) |
| [Glossaries](features/glossaries.md) | Bilingual terms, AI suggestion, import/export |
| [Knowledge map & home](features/knowledge-map.md) | Knowledge Map terms, resource links, home hub graph |
| [Global search](features/global-search.md) | `/search` page: documents, articles, wiki spaces, knowledge bases, media (name, channel, updated filters) |
| [Ontology — objects, links, datasets](features/ontology.md) | Object/link types, instances, data sources, datasets |
| [Catalog (Datasets · Semantic Model · Data Insights)](features/data-layer.md) | Catalog + semantic model: datasets, relationships (FK edges), quality rules, metrics, file ingest, profile/schema, row editing (`data:*`); Data Insights stories of findings, each with its own source (`explorer:*`) |
| [Ontology Functions](features/ontology-functions.md) | Three Suite Apps (Manager, Object Explorer, Function Editor), PG-backed functions, ofs runtime |
| [Chamber (decision systems)](features/app-builder.md) | Register and run decision-system UIs as Chamber apps; API-server proxy + identity headers; gallery / run / registry settings |
| [Ontology Function Client](features/ontology-sdk.md) | `openkms_functions` Client / `@function` / edits; string api names |
| [Ontology Rules](features/ontology-rules.md) | Business judgements stored as rules: a condition over one type and its links, writing one derived property on the objects that match |
| [Object Explorer](features/object-explorer.md) | Cypher exploration, list view, instance graph layout and rendering |
| [Knowledge Extractor](features/knowledge-extractor.md) | Extraction profiles (`knowledge_extractor:*`): object/link/action mappings, runs, candidate review, apply/revert, provenance |
| [Pipelines, jobs & models](features/pipelines-and-jobs.md) | Pipeline templates, procrastinate jobs, provider/model registry (multimodal image/video models planned) |
| [Console & authentication](features/console-and-auth.md) | Permission catalog, Console UX, OIDC/local auth, system settings, user Settings (API keys), feature toggles |
| [Kubernetes clusters](features/kubernetes-clusters.md) | Console BYO cluster: browse Deployments/Services/Pods, logs, apply/delete; register a Service in Chamber |
| [Connectors](features/connectors.md) | `/connectors` sync & search_tool kinds, dataset outputs, Tushare sync jobs, schedules, Agents `web_search` |
| [Agents (project workspaces)](features/openkms-agents.md) | Deep Agents chat, files, local/remote git, plan mode, openKMS research tools |
| [openkms-skill](features/openkms-skill.md) | Agent Skill + CLI (`openkms-skill/`); openKMS Agents, Claude Code, OpenCode, etc. — not a substitute for domain in-app assistants |
| [Tutorial: Understanding the ontology (Kanban lab)](tutorials/understanding-ontology.md) | Learn ontology by building a mini Kanban (Project / WorkItem / Person + decision FoO) |
| [Tutorial: Tushare market ontology (DIY)](tutorials/tushare-market-ontology.md) | Domain case study: sync → Stock → FoO (requires ontology intro) |

## Cross-cutting reference

| Page | Covers |
|---|---|
| [Knowledge types](features/knowledge-types.md) | Taxonomy (artifacts, indexes, dimensions); **insect-research** workflow table; **when to add a Recordings/Video functionality** ([anchor](features/knowledge-types.md#video-as-functionality)) |
| Data models | Schema for every persisted table |

## Where to add new content

When something changes in code, edit the most specific page in the table above:

- **New schema column** → Data models **and** the feature page that uses it.
- **New feature surface** → its dedicated feature page; if no page fits, add a new file under `docs/features/`, link it here, and add a `nav:` entry in `mkdocs.yml`.

See [Doc conventions for AI agents](developer/doc-conventions.md) for the full editing checklist.
