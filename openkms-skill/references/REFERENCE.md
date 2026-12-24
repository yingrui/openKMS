# openkms-skill — CLI ↔ HTTP reference

Part of [agentskills.io](https://agentskills.io/specification) **`references/`** (load on demand from `SKILL.md`).

Paths below are relative to `api_base_url` from `config.yml`. The **CLI** sends `Authorization: Bearer <api_key>` on every request.

**Agents:** do **not** read this file end-to-end and do **not** reimplement these calls with `curl` or custom HTTP — use `python scripts/cli.py …` only. When you need to confirm a CLI↔HTTP mapping, **grep the full CLI phrase in backticks** (one command per table row), e.g. ``grep '`kb ask`' references/REFERENCE.md`` or ``grep '`jobs get`' …``. Avoid bare `list` / `get`. Humans use the full table for skill maintenance and code review.

## config.yml

```yaml
api_base_url: "http://127.0.0.1:8102"
api_key: "okms.xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx.your-secret"
# optional: when set, documents list|upload and articles list|create|from-url may omit --channel-id
# default_document_channel_id: "uuid"
# default_article_channel_id: "uuid"
# optional: default pipeline for document-channels create (see pipelines list --table)
# default_pipeline_id: "pipeline_baidu_doc_parse"
```

All mutating CLI commands accept `-y`/`--yes` and `--dry-run` (see `SKILL.md`). On a non-TTY, writes without `--yes` exit 2.

Create keys in the openKMS web app: **Settings** (header user menu → **Settings**, `/settings`) → **API keys** section. The full token is shown only once at creation time.

## Endpoints used by `scripts/cli.py`

### Auth & search

| CLI | Method | Path | Notes |
|---|---|---|---|
| `ping` | GET | `/api/auth/me` | Returns the authenticated user's profile + permissions. |
| `api spec` | GET | `/openapi.json` | The backend's generated OpenAPI document, as an index of `{method, path, summary}`. `--path /api/<area>` narrows by prefix, `--method` by verb, `--full` prints the operation objects (parameters, request body, responses). |
| `search` | GET | `/api/search` | Query params: `q` (required), `types` (`all` or comma list of `documents,articles,wiki_spaces,knowledge_bases`), `document_channel_id`, `article_channel_id`, `updated_after`, `updated_before` (ISO-8601), `limit` (1-100, default 30). Returns sections grouped by content type with `items[{id,name,kind,url_path,channel_id,channel_name,updated_at}]` and per-type `total`. |

### Channels

| CLI | Method | Path | Notes |
|---|---|---|---|
| `document-channels list` | GET | `/api/document-channels` | Default: JSON tree. Pass `--tree` for indented human-readable names + ids. |
| `document-channels create` | POST | `/api/document-channels` | Body `{name, sort_order, description?, parent_id?}`. Optional CLI `--pipeline-id` (or `default_pipeline_id` in config) triggers a follow-up PUT to set `pipeline_id`. Requires `--yes` / `--dry-run` on non-TTY. |
| `document-channels delete` *(write)* | DELETE | `/api/document-channels/{id}` | Deletes the channel; delete children (or move them) first. 204. |
| `document-channels update` | PUT | `/api/document-channels/{id}` | Partial body: `name`, `description`, `parent_id`, `sort_order`, `pipeline_id`, `auto_process`, `extraction_model_id`, `extraction_schema` (CLI: `--extraction-schema-json`). Gated. |
| `pipelines list` | GET | `/api/pipelines` | JSON `{items, total}`; each item has `id`, `name`, `description`, `is_active`, `command`, … CLI `--table` prints `id`, `name`, and active/inactive. Read-only. |
| `article-channels list` | GET | `/api/article-channels` | Default: JSON. `--tree` for human-readable. |
| `article-channels create` | POST | `/api/article-channels` | Same create shape as document channels. Gated. |
| `article-channels delete` *(write)* | DELETE | `/api/article-channels/{id}` | 204. Articles inside are not moved for you — reparent or delete them first. |
| `article-channels update` | PUT | `/api/article-channels/{id}` | Partial: `name`, `description`, `parent_id`, `sort_order`. Gated. |

### Documents

| CLI | Method | Path | Notes |
|---|---|---|---|
| `documents list` | GET | `/api/documents` | Query: `channel_id?`, `search?`, `limit?`, `offset?`. If `--channel-id` is omitted, `default_document_channel_id` from `config.yml` is used when set. |
| `documents get` | GET | `/api/documents/{id}` | Full document, including `markdown`, `series_id`, `effective_from` / `effective_to`, `lifecycle_status`, `is_current_for_rag`. 404 if user lacks access to the document's channel. |
| `documents markdown` | GET | `/api/documents/{id}` | Same as `get`; CLI extracts `.markdown` and writes to stdout (or `--out FILE`). |
| `documents upload` | POST multipart | `/api/documents/upload` | Fields: `file`, `channel_id`. For `.xlsx` the server builds a sheet preview synchronously; for other types it enqueues the channel pipeline if `auto_process` is on. |
| `documents delete` *(write)* | DELETE | `/api/documents/{id}` | Removes the document and its versions. Use `documents lifecycle patch --lifecycle-status withdrawn` instead when the record must stay. |
| `documents relationships list` | GET | `/api/documents/{id}/relationships` | `{outgoing:[{id, relation_type, peer_document_id, peer_document_name, note, created_at}], incoming:[…]}`. |
| `documents lifecycle patch` *(write)* | PATCH | `/api/documents/{id}/lifecycle` | Partial JSON: `series_id`, `effective_from`, `effective_to`, `lifecycle_status`; CLI mirrors document-detail fields. `--clear-effective-from` / `--clear-effective-to` send JSON `null`. |
| `documents relationships create` *(write)* | POST | `/api/documents/{id}/relationships` | Body `{target_document_id, relation_type, note?}`. `relation_type ∈ {supersedes, amends, implements, see_also}`. Edge is **source** = path `id` → **target**. |
| `documents relationships delete` *(write)* | DELETE | `/api/documents/{id}/relationships/{relationship_id}` | **Outgoing only** (row's `source_document_id` must equal `{id}`). To remove an edge that appears under *incoming* for doc B, call `delete` with `--id` set to the **source** document and that edge's `id`. 204. |

### Articles

| CLI | Method | Path | Notes |
|---|---|---|---|
| `articles list` | GET | `/api/articles` | Query: `channel_id?`, `search?`, `limit?`, `offset?`. If `--channel-id` is omitted, `default_article_channel_id` from `config.yml` is used when set. Returns `{items, total}`. |
| `articles get` | GET | `/api/articles/{id}` | Full article, including `markdown`. |
| `articles markdown` | GET | `/api/articles/{id}` | Extracts `.markdown` for stdout/file. |
| `articles put-markdown` *(write)* | PUT | `/api/articles/{id}/markdown` | Body `{markdown}`. CLI accepts `--file` or `--markdown`. Use it to refresh an article the CLI created earlier. |
| `articles create` | POST | `/api/articles` | Body `{channel_id, name, markdown, origin_article_id?}`. CLI accepts `--markdown` inline or `--markdown-file`. |
| `articles delete` *(write)* | DELETE | `/api/articles/{id}` | 204. |
| `articles from-url` | GET (external) + POST | `/api/articles` | CLI fetches the URL, simplifies HTML to text via regex heuristic, then POSTs. Sets `origin_article_id` to the source URL (truncated 512). |
| `articles reviews latest` | GET | `/api/articles/{id}/reviews/latest` | Latest persisted LLM rubric review. `result`: `{overall_score, pass, summary, criteria[{id,label,score,notes}], suggestions[]}`. 404 when none yet. |
| `articles reviews list` | GET | `/api/articles/{id}/reviews` | Query `limit?` (1–50, default 20). `{items:[ArticleReviewResponse…]}`. |
| `articles review run` *(write)* | POST | `/api/articles/{id}/review` | Body optional `{model_id?, prompt?}`; uses channel `review_model_id` / `review_prompt` / `review_criteria` when omitted. Returns saved `ArticleReviewResponse`. |
| `articles relationships list` | GET | `/api/articles/{id}/relationships` | `{outgoing:[{id, relation_type, peer_article_id, peer_article_name, note, created_at}], incoming:[…]}`. |
| `articles relationships create` *(write)* | POST | `/api/articles/{id}/relationships` | Body `{target_article_id, relation_type, note?}`. Same `relation_type` set as documents (`supersedes`, `amends`, `implements`, `see_also`). |
| `articles relationships delete` *(write)* | DELETE | `/api/articles/{id}/relationships/{relationship_id}` | **Outgoing only** (same rule as `documents relationships delete`). 204. |
| `articles attachments list` | GET | `/api/articles/{id}/attachments` | `[{id, article_id, storage_path, original_filename, size_bytes, content_type, created_at}]`. |
| `articles attachments upload` *(write)* | POST multipart | `/api/articles/{id}/attachments` | Field `file`; bytes are stored under `articles/{id}/attachments/<safe>` and an `ArticleAttachment` row is created. Any content type. |
| `articles attachments delete` *(write)* | DELETE | `/api/articles/{id}/attachments/{attachment_id}` | Removes the row and the stored object. 204. |

### Wiki

| CLI | Method | Path | Notes |
|---|---|---|---|
| `wiki-spaces list` | GET | `/api/wiki-spaces` | Requires `wikis:read` (server-enforced). |
| `wiki-spaces get` | GET | `/api/wiki-spaces/{id}` | Includes semantic settings. |
| `wiki-spaces create` | POST | `/api/wiki-spaces` | Requires `wikis:write`. |
| `wiki-spaces update` *(write)* | PATCH | `/api/wiki-spaces/{id}` | Partial: name, description, semantic_* fields. |
| `wiki-spaces semantic-index` *(write)* | POST | `/api/wiki-spaces/{id}/semantic-index` | Embed pages for semantic-matches. |
| `wiki-spaces documents list` | GET | `/api/wiki-spaces/{space_id}/documents` | Linked channel documents (reference only). |
| `wiki-spaces documents link` | POST | `/api/wiki-spaces/{space_id}/documents` | Body `{document_id}`. 409 if already linked. Gated. |
| `wiki-spaces documents unlink` | DELETE | `/api/wiki-spaces/{space_id}/documents/{document_id}` | Removes link only. Gated. |
| `wiki list-pages` | GET | `/api/wiki-spaces/{space_id}/pages` | Paginated. |
| `wiki pages semantic-matches` | GET | `/api/wiki-spaces/{space_id}/pages/semantic-matches` | Query `q` (required), optional `top_k`, `text_match_limit`. Substring title/path first; else semantic `semantic_matched_pages` when embeddings exist. |
| `wiki get-page` | GET | `/api/wiki-spaces/{space_id}/pages/by-path/{path}` | `path` is Obsidian-style; CLI URL-encodes with `safe=""`. |
| `wiki put-page` | PUT | `/api/wiki-spaces/{space_id}/pages/by-path/{path}` | Body `{title, body, metadata: null}`. Upserts. |
| `wiki files list` | GET | `/api/wiki-spaces/{space_id}/files` | All **stored files** for the space: vault imports (including **`.md`** and assets), uploads, etc. — not “attachments only”. Response `{items:[{id,filename,content_type,size_bytes,wiki_page_id,created_at}], total}`. |
| `wiki files delete` | DELETE | `/api/wiki-spaces/{space_id}/files/{file_id}` | Deletes **one stored-file row** (same list as above): may be a vault-mirrored `.md`, an image, or any other stored object. Removes DB row + storage object when configured. **Distinct from** editing page body via `wiki put-page`. Gated. |

### Knowledge bases

| CLI | Method | Path | Notes |
|---|---|---|---|
| `knowledge-bases create` *(write)* | POST | `/api/knowledge-bases` | Body `{name, description?, embedding_model_id?}`; optional `--wiki-space-ids-json` / `--semantic-model-ids-json` / `--ontology-group-ids-json` link each id afterwards. An embedding model is required before `kb index` runs. |
| `knowledge-bases delete` *(write)* | DELETE | `/api/knowledge-bases/{id}` | 204. |
| `knowledge-bases list` | GET | `/api/knowledge-bases` | |
| `knowledge-bases get` | GET | `/api/knowledge-bases/{id}` | Includes counts (documents, wiki spaces, chunks, FAQs) + embedding status. |
| `knowledge-bases search` | POST | `/api/knowledge-bases/{id}/search` | Body `{query, limit?}`. Returns ranked chunk + FAQ matches; chunk hits from wiki pages include `wiki_page_id` / `wiki_space_id`. |
| `knowledge-bases ask` | POST | `/api/knowledge-bases/{id}/ask` | Body `{question}`. Proxies to the QA agent — returns a grounded answer with source citations. Slower than `kb search` (LLM in the loop). |
| `knowledge-bases index` *(write)* | POST | `/api/knowledge-bases/{id}/index-job` | Queue full KB reindex (documents + all linked wiki spaces + FAQ embeddings). Returns `JobResponse`; requires `embedding_model_id` on the KB. |
| `knowledge-bases wiki-spaces list` | GET | `/api/knowledge-bases/{kb_id}/wiki-spaces` | Wiki spaces linked for KB indexing. |
| `knowledge-bases wiki-spaces link` *(write)* | POST | `/api/knowledge-bases/{kb_id}/wiki-spaces` | Body `{wiki_space_id}`. |
| `knowledge-bases wiki-spaces unlink` *(write)* | DELETE | `/api/knowledge-bases/{kb_id}/wiki-spaces/{wiki_space_id}` | Drops wiki chunks for that space. |
| `knowledge-bases wiki-spaces reindex` *(write)* | POST | `/api/knowledge-bases/{kb_id}/wiki-spaces/{wiki_space_id}/index-job` | Re-index pages from one linked wiki space. Returns `JobResponse` — poll with `jobs get`. |
| `knowledge-bases faqs list` | GET | `/api/knowledge-bases/{id}/faqs` | Paginated. |
| `knowledge-bases faqs create` | POST | `/api/knowledge-bases/{id}/faqs` | Body `{question, answer}`. |
| `knowledge-bases faqs polish` *(write)* | POST | `/api/knowledge-bases/{id}/faqs/polish` | Preview polish; body `{question, answer}`. |

### Glossaries

| CLI | Method | Path | Notes |
|---|---|---|---|
| `glossaries list` | GET | `/api/glossaries` | `{items, total}`. |
| `glossaries get` | GET | `/api/glossaries/{id}` | Includes `term_count`. |
| `glossaries create` *(write)* | POST | `/api/glossaries` | Body `{name, description?}`. |
| `glossaries update` *(write)* | PUT | `/api/glossaries/{id}` | Partial `{name?, description?}`; empty update exits 2. |
| `glossaries delete` *(write)* | DELETE | `/api/glossaries/{id}` | Deletes all terms first; 204, CLI prints one line. |
| `glossaries export` | GET | `/api/glossaries/{id}/export` | `{glossary_id, glossary_name, exported_at, terms:[…]}`. |
| `glossaries import` *(write)* | POST | `/api/glossaries/{id}/import` | Body `{terms:[{primary_en?, primary_cn?, definition?, synonyms_en?, synonyms_cn?}], mode:"append"\|"replace"}`. `--terms-file` may be that object or a bare JSON array (then `--mode` applies). |
| `glossaries terms list` | GET | `/api/glossaries/{id}/terms` | Optional `?search=` substring filter. |
| `glossaries terms get` | GET | `/api/glossaries/{id}/terms/{term_id}` | — |
| `glossaries terms create` *(write)* | POST | `/api/glossaries/{id}/terms` | At least one of `primary_en` / `primary_cn`. Optional `--synonyms-en-json` / `--synonyms-cn-json` (JSON arrays). |
| `glossaries terms update` *(write)* | PUT | `/api/glossaries/{id}/terms/{term_id}` | Partial fields; empty update exits 2. |
| `glossaries terms delete` *(write)* | DELETE | `/api/glossaries/{id}/terms/{term_id}` | 204. |
| `glossaries terms suggest` *(write)* | POST | `/api/glossaries/{id}/terms/suggest` | Body `{primary_en?, primary_cn?}`; calls default LLM (same confirm gate as other writes). |

### Ontology (Neo4j graph)

| CLI | Method | Path | Notes |
|---|---|---|---|
| `ontology cypher` | POST | `/api/ontology/explore` | Body `{cypher}`. **Read-only**: server rejects `CREATE/MERGE/DELETE/SET/REMOVE/DETACH/DROP/CALL/apoc/dbms`; query must contain `RETURN`. |
| `ontology text-to-cypher` | POST | `/api/ontology/text-to-cypher` | Body `{question}`. Grounded in current ontology object/link types. Requires a default LLM configured. |
| `ontology answer` | POST | `/api/ontology/answer` | Body `{question, cypher, columns, rows}`. Summarises a Cypher result back to NL. |
| `ontology ask` | (chain) | three calls above | Convenience: text-to-cypher → explore → answer. CLI emits `{question, cypher, explanation, columns, rows, answer}`. |

### Ontology — object types (`ontology objects`)

All write subcommands accept `--yes` / `--dry-run`. Without `--yes` on non-TTY stdin → exit 2 (no HTTP call).

| CLI | Method | Path | Body / params |
|---|---|---|---|
| `ontology objects list` | GET | `/api/object-types` | Optional `?is_master_data=true&count_from_neo4j=true`. Returns `{items:[ObjectType], total}`. |
| `ontology objects get` | GET | `/api/object-types/{id}` | Optional `?count_from_neo4j=true`. |
| `ontology objects create-type` *(write)* | POST | `/api/object-types` | CLI flag `--api-name`. Body `{name, api_name?, description?, dataset_id?, key_properties?, is_master_data, display_property?, properties:[{name,type,required}]}`. `key_properties` is a list (CLI `--key-properties a,b`): the columns that identify an object, one or several. `api_name` is the frozen identifier `client("…")` and Cypher labels use: auto-generated from an ASCII `name`, **required** for a name with no ASCII (e.g. 中文), `400` when malformed/taken. `key_property` / `display_property` must be declared properties. Response carries `api_name` + `neo4j_label` (same value for new types). |
| `ontology objects update-type` *(write)* | PUT | `/api/object-types/{id}` | Only the flags you pass are sent (all `ObjectTypeUpdate` fields optional). Empty update exits 2. `name` is display only; **`api_name` is frozen** — it is accepted only while unset (legacy row), otherwise `400`. |
| `ontology objects delete-type` *(write)* | DELETE | `/api/object-types/{id}` | Cascades; no body. |
| `ontology objects search` | POST | `/api/object-types/search` | One query over the ontology: `{q, type_ids?, per_type?}` → per type `{total, sample:[{id,label}]}`, smallest match count first. Read ACL per type; types outside the caller's read scope are neither searched nor counted. No CLI command yet. |
| `ontology objects links` | GET | `/api/object-types/{id}/objects/{object_id}/links` | One hop from one object: its neighbours grouped by link type (`?per_link=`, default 10). Each group carries `direction`, the target type, and `{id,label,data}` per neighbour plus `has_more`. This is the read behind an Object View; no CLI command yet. |
| `ontology objects instances list` | GET | `/api/object-types/{id}/objects` | `?search=&limit=&offset=&prop.<name>=v`. **Graph only** — index the type first. Filters/paging run in Neo4j. `409` when no Neo4j data source is configured, `503` when the graph is unreachable, `indexed:false` when the type has rows to index but the label is empty. |
| `ontology objects instances get` | GET | `/api/object-types/{type-id}/objects/{id}` | Graph only; 404 when the node is absent (including a queue-only object — index first). Use the `id` the list returned. |
| `ontology objects instances create` *(write)* | POST | `/api/object-types/{type-id}/objects` | Body `{data: {…property values…}}`. |
| `ontology objects instances update` *(write)* | PUT | `/api/object-types/{type-id}/objects/{id}` | Body `{data: {…}}`. |
| `ontology objects instances delete` *(write)* | DELETE | `/api/object-types/{type-id}/objects/{id}` | — |
| `ontology objects sync-neo4j` *(write)* | POST | `/api/object-types/index-to-neo4j` | Body `{neo4j_data_source_id}`. Returns `{object_types_indexed, nodes_created}`. Indexes every object type that has a linked dataset or stored instances. **Run after dataset/queue changes — object reads come from the graph.** Add `?prune=true` (`--prune`) when the type mirrors a table you own: it deletes nodes whose source row is gone (indexing is MERGE-only otherwise). |
| `ontology objects sync-neo4j-type` *(write)* | POST | `/api/object-types/{id}/index-to-neo4j` | Same body; `--prune` → `?prune=true`. One type only (dataset rows or `object_instances` when no dataset). |

### Ontology — link types (`ontology links`)

| CLI | Method | Path | Body / params |
|---|---|---|---|
| `ontology links list` | GET | `/api/link-types` | Optional `?count_from_neo4j=true`. |
| `ontology links get` | GET | `/api/link-types/{id}` | Optional `?count_from_neo4j=true`. |
| `ontology links create-type` *(write)* | POST | `/api/link-types` | CLI flag `--api-name`. Body `{name, api_name?, source_object_type_id, target_object_type_id, cardinality, description?, dataset_id?, source_key_property?, target_key_property?, source_dataset_column?, target_dataset_column?}`. `cardinality ∈ {one-to-one, one-to-many, many-to-one, many-to-many}` (default `one-to-many`). `api_name` is frozen, same rules as object types. |
| `ontology links update-type` *(write)* | PUT | `/api/link-types/{id}` | Only the flags you pass are sent. Empty update exits 2. |
| `ontology links delete-type` *(write)* | DELETE | `/api/link-types/{id}` | — |
| `ontology links instances list` | GET | `/api/link-types/{id}/links` | `?limit=&offset=&source_object_id=&source_key_value=`. **Graph only** — index the link type first. `409` without a Neo4j data source, `indexed:false` when the junction/FK/saved rows are not indexed. Endpoint values are the ids the object API shows. |
| `ontology links instances create` *(write)* | POST | `/api/link-types/{type-id}/links` | Body `{source_object_id, target_object_id}`. Writes `link_instances` **and** MERGEs the edge (same request); `409` when an endpoint is not in the graph yet — index the object types first. **Server rejects when type is m2m+dataset** (junction table is the source of truth) — surface the 4xx. |
| `ontology links instances delete` *(write)* | DELETE | `/api/link-types/{type-id}/links/{id}` | Deletes the queue row **and** the edge. Same m2m+dataset rejection rule. |
| `ontology links sync-neo4j` *(write)* | POST | `/api/link-types/index-to-neo4j` | Body `{neo4j_data_source_id}`. Returns `{link_types_indexed, relationships_created}`. Junction / source-FK datasets or saved link rows. |
| `ontology links sync-neo4j-type` *(write)* | POST | `/api/link-types/{id}/index-to-neo4j` | Same body. One link type only. |

### Ontology — functions / action-types / groups

**Authoring Function Python source** (templates, Client API, `uses=`, allowed imports): see **[functions-authoring.md](functions-authoring.md)**. **Action types** (built-in CRUD `rule_type`, execute addressing, convert/delete): see **[actions-authoring.md](actions-authoring.md)**. This table is CLI ↔ HTTP only.

| CLI | Method | Path | Notes |
|---|---|---|---|
| `ontology functions list` | GET | `/api/ontology/functions` | |
| `ontology functions get` | GET | `/api/ontology/functions/{id}` | |
| `ontology functions update` *(write)* | PATCH | `/api/ontology/functions/{id}` | Optional `status=archived` before delete. |
| `ontology functions create` *(write)* | POST | `/api/ontology/functions` | `api_name`, `display_name`, optional `source_code` / schemas. |
| `ontology functions save-version` *(write)* | POST | `/api/ontology/functions/{id}/versions` | Body requires `source_code`. |
| `ontology functions validate` *(write)* | POST | `/api/ontology/functions/{id}/validate` | Body `OntologyFunctionVersionCreate` (source required). |
| `ontology functions publish` *(write)* | POST | `/api/ontology/functions/{id}/publish` | Optional `?version_id=`. |
| `ontology functions execute` *(write)* | POST | `/api/ontology/functions/{id}/execute` | Body `{input, version_id?, use_published?}`. |
| `ontology functions execute-by-api-name` *(write)* | POST | `/api/ontology/functions/by-api-name/{api_name}/execute` | Published only. |
| `ontology functions executions` | GET | `/api/ontology/functions/{id}/executions` | |
| `ontology functions delete` *(write)* | DELETE | `/api/ontology/functions/{id}` |
| `ontology domain-services list` | GET | `/api/ontology/domain-services` | Domain Services a Function can call with `client.external("name")`. Secrets are never returned (`has_secret` only). |
| `ontology domain-services create` | POST | `/api/ontology/domain-services` | `{api_name, display_name, context_id?, kind: http\|k8s_service, base_url? (http), cluster_id?/namespace?/service?/port?/base_path? (k8s_service), auth_kind: none\|bearer\|header\|hmac, auth_header_name?, secret?, allowed_paths[], timeout_seconds?}`. `k8s_service` is called by the backend through the cluster — use it when the target is a cluster Service. |
| `ontology domain-services objects create` | POST | `/api/ontology/domain-services/contexts/{id}/objects` | `{name, description?, is_root?}` — aggregate-level ubiquitous-language noun (not an Object Type); `is_root` = optional aggregate-entry role |
| `ontology domain-services objects update` | PATCH | `/api/ontology/domain-services/contexts/{id}/objects/{object_id}` | `{name?, description?, is_root?}` — `--is-root` / `--no-is-root` |
| `ontology domain-services objects delete` | DELETE | `/api/ontology/domain-services/contexts/{id}/objects/{object_id}` | Remove a domain object |
| `ontology domain-services associations create` | POST | `/api/ontology/domain-services/contexts/{id}/associations` | `{from_object_id, to_object_id, name, description?}` — model edge inside one context |
| `ontology domain-services associations delete` | DELETE | `/api/ontology/domain-services/contexts/{id}/associations/{association_id}` | Remove an association |
| `ontology domain-services relations list` | GET | `/api/ontology/domain-services/relations` (or `…/contexts/{id}/relations`) | Strategic Context Map edges. Runtime resolve/call does not read them. |
| `ontology domain-services relations create` | POST | `/api/ontology/domain-services/relations` | `{kind: partnership\|shared_kernel\|upstream_downstream\|customer_supplier, from_context_id, to_context_id, description?}` |
| `ontology domain-services relations delete` | DELETE | `/api/ontology/domain-services/relations/{id}` | Remove a Context Map edge |
| `ontology domain-services clusters` | GET | `/api/ontology/domain-services/k8s-clusters` | Cluster ids usable by a `k8s_service` entry |
| `ontology domain-services resolve` | POST | `/api/ontology/domain-services/by-api-name/{api_name}/resolve` | Runtime use only — the Function client calls it. |
| `ontology action-types list` | GET | `/api/ontology/action-types` | All statuses (including archived). Response carries `webhook_service_id` / `webhook_service_name` / `webhook_path`. |
| `ontology action-types create` *(write)* | POST | `/api/ontology/action-types` | `--webhook-service turtle --webhook-path /api/webhooks/…` registers an **Action webhook**: after a successful run the platform POSTs a fixed envelope (action, the object it acted on, input, applied ids, caller, log id). Best-effort after commit; path must be inside the service's allowlist. Works for built-in and function rules — the destination is not code. |
| `ontology action-types get` | GET | `/api/ontology/action-types/{id}` | |
| `ontology action-types create` *(write)* | POST | `/api/ontology/action-types` | **`--rule-type` required.** Prefer `object_create` / `object_modify` / `object_delete` (no Function). Use `function` + `--function-id` only for custom FoO. |
| `ontology action-types update` *(write)* | PATCH | `/api/ontology/action-types/{id}` | `--rule-type` / `--clear-function` / `--status`. Switching to built-in clears Function binding. |
| `ontology action-types delete` *(write)* | DELETE | `/api/ontology/action-types/{id}` | Frees `api_name` (archive alone does not). |
| `ontology action-types execute` *(write)* | POST | `/api/ontology/action-types/{id}/execute` | Body `{object_id?, input}`. |
| `ontology action-types logs` | GET | `/api/ontology/action-types/{id}/logs` | |
| `ontology groups list` | GET | `/api/ontology/groups` | |
| `ontology groups get` | GET | `/api/ontology/groups/{id}` | |
| `ontology groups create` *(write)* | POST | `/api/ontology/groups` | |
| `ontology groups update` *(write)* | PATCH | `/api/ontology/groups/{id}` | |

### Data sources / datasets / connectors / jobs

| CLI | Method | Path | Notes |
|---|---|---|---|
| `data-sources list` | GET | `/api/data-sources` | Use to find Neo4j id for `sync-neo4j`. |
| `data-sources get` | GET | `/api/data-sources/{id}` | |
| `data-sources create` *(write)* | POST | `/api/data-sources` | |
| `data-sources test` *(write)* | POST | `/api/data-sources/{id}/test` | |
| `datasets list` | GET | `/api/datasets` | Optional `?data_source_id=` / `?kind=table\|file` / `?search=` / `?limit=` / `?offset=`. |
| `datasets get` | GET | `/api/datasets/{id}` | |
| `datasets discover` | GET | `/api/datasets/from-source/{data_source_id}` | Tables in a data source that can be registered. |
| `datasets aggregate` | POST | `/api/datasets/{id}/aggregate` | Body `{group_by, aggregates, filters?, order_by?, limit?, offset?}` — group by columns (optionally by a date grain) with `count/sum/avg/min/max` (`--aggregate "fn[:column][=name]"`, repeatable). The dataset-side answer to "by month". |
| `datasets rows` | POST | `/api/datasets/{id}/rows/query` | Body `{filters:[{field, op, value}], sort?, order?, limit?, offset?, after?}` — **filters address the table's columns** (AND-ed, the same operator whitelist as `semantic-models query`); `--filter "column op value"` is repeatable (`between` = `a..b`, `in` = `a,b`). Response adds `columns` (a filtered-out result still renders a header) and `capped`. |
| `datasets metadata` | GET | `/api/datasets/{id}/metadata` | Column metadata. |
| `datasets create` *(write)* | POST | `/api/datasets` | Register existing table. |
| `datasets update` *(write)* | PUT | `/api/datasets/{id}` | **Partial** update. Body from any of `--display-name`, `--description`, `--domain`, `--tags` (csv), `--business-definition`, `--sensitivity public\|internal\|confidential\|restricted\|""`, `--primary-key` (csv), `--unique-keys` (`"a,b;c"`), `--editable true|false`, `--ai-instructions`, `--ai-synonyms`, `--ai-examples`. |
| `datasets delete` *(write)* | DELETE | `/api/datasets/{id}` | Removes the catalog entry, not the table. |
| `datasets column-description` *(write)* | PUT | `/api/datasets/{id}/columns/{column}` | Body from `--description` and/or `--time-format` — set a physical column's description and its **time period** format. `--time-format "%G-W%V"` marks a text column as a week; the calendar is **derived** from the format (smallest unit wins: `%V`→week, `%m`→month, `%Y`→year). Passing only one field leaves the other unchanged.
| `datasets profile` | GET | `/api/datasets/{id}/profile` | Computed column profile (row count, null/distinct/min/max). |
| `datasets schema-history` | GET | `/api/datasets/{id}/schema-history` | Captured schema snapshots (newest first). |
| `datasets joins list` | GET | `/api/dataset-joins` | Optional `?dataset_id=`. |
| `datasets joins add` *(write)* | POST | `/api/dataset-joins` | Body `{from_dataset_id, to_dataset_id, from_columns:[…], to_columns:[…], required, from_unique}`. `from` = many side (FK holder), `to` = one side (referenced key); `required=true` → INNER (only matched rows), default `false` → LEFT. `from_unique=true` marks the FK side unique too (**1 → 1**), which makes the relationship traversable backwards. Composite keys: aligned `from_columns`/`to_columns` arrays. |
| `datasets joins delete` *(write)* | DELETE | `/api/dataset-joins/{join_id}` | |
| `datasets ingest` *(write)* | POST | `/api/dataset-ingests` → `…/preview` → `…/load` | Upload a file, parse it, load into a data-layer PostgreSQL table. |
| `datasets file-create` *(write)* | POST | `/api/datasets` | Body `{kind:"file", display_name}` — a **file dataset**: immutable, numbered versions of files (parquet/csv/jsonl) in the platform bucket. No table, no joins. |
| `datasets versions` | GET | `/api/dataset-versions/{id}` | Versions oldest first: `draft` (being assembled) · `published` (frozen, pinnable) · `deprecated` (kept). |
| `datasets version-get` | GET | `/api/dataset-versions/{id}/{version}` | One version with its files (name, rows, bytes, sha256, date range, `reused_from_version`) and `manifest_key`. |
| `datasets version-open` *(write)* | POST | `/api/dataset-versions/{id}` | Open the next draft. `--from-version N` reuses that version's files (references, no copy). |
| `datasets file-put` *(write)* | POST | `/api/dataset-versions/{id}/{version}/files` | Upload one file into a draft (`--path`); the server records rows, bytes, sha256 and the file's date range. |
| `datasets file-get` | GET | `…/files/{name}/url` + sha256 check | Presigned download (`--out DIR`) that verifies the hash against the published file. |
| `datasets version-delete` *(write)* | DELETE | `/api/dataset-versions/{id}/{version}` | Delete a **draft**; a published version is kept (deprecate instead). |
| `datasets version-publish` *(write)* | POST | `…/{version}/publish` | Freeze: writes `manifest.json`, becomes pinnable. Adding data afterwards means a new version. |
| `datasets version-deprecate` *(write)* | POST | `…/{version}/deprecate` | Mark superseded; stays readable. |
| `datasets file-rows` | GET | `…/{version}/rows` | Column + row selection: `--columns`, `--start`, `--end`, `--limit`, `--offset`. Files outside the window are skipped unread. **Not a join, not SQL.** |
| `datasets file-preview` | GET | `…/{version}/preview` | First rows of the version's first file. |
| `datasets quality list` | GET | `/api/datasets/{id}/quality-rules` | Declarative quality rules + last status. |
| `datasets quality add` *(write)* | POST | `/api/datasets/{id}/quality-rules` | Body `{name, rule_type, column_name, config}`. |
| `datasets quality update` *(write)* | PUT | `/api/datasets/{id}/quality-rules/{rule_id}` | Body from `--name`, `--column`, `--severity`, `--enabled true|false`, `--config` (JSON, replaces the config object). |
| `datasets quality run` *(write)* | POST | `/api/datasets/{id}/quality-rules/{rule_id}/run` | Prints the **run** it produced (`status`, `checked_count`, `failed_count`, `detail`) — the POST answers with the rule, which carries only `last_status`. |
| `datasets quality runs` | GET | `/api/datasets/{id}/quality-rules/{rule_id}/runs` | A rule's run history, newest first. |
| `datasets quality delete` *(write)* | DELETE | `/api/datasets/{id}/quality-rules/{rule_id}` | |
| `action-types execute --id` *(write)* | POST | `/api/ontology/action-types/{id}/execute` | One object: `{"object_id": …, "input": {…}}`. |
| `action-types execute-batch --id` *(write)* | POST | `/api/ontology/action-types/{id}/execute-batch` | A set the exploration selected: `{"object_ids": [...], "input": {…}}`, ≤ 200, per-object outcome. |
| `explorations list` | GET | `/api/explorations` | Saved object sets — mine plus everything `shared`; `?object_type_id=`. |
| `explorations get` | GET | `/api/explorations/{id}` | Its `filters` and `layout`, with the type name. |
| `explorations add` *(write)* | POST | `/api/explorations` | Body `{name, object_type_id, filters, layout, visibility}`. `filters` are the UI's own strings (`prop:op:value`, `@link/prop:op:value`); `layout` is `{charts, columns, sorts, perspective}` from `--chart` / `--column` / `--sort` / `--perspective`: `columns` is the Results table's column order (`tables` on a row stored earlier is read as its first table); `--perspective explore|results` stores which view the exploration opens on; a chart is `{"prop": …}` plus optional `split` (cross-tab) or `metric`+`measure` (`sum|avg|min|max` of a numeric property, own or through one link) — pass the whole object as JSON. Stores **conditions, not results**. |
| `explorations update` *(write)* | PATCH | `/api/explorations/{id}` | Owner only. `--filter` / `--chart` / `--sort` replace those lists; `--visibility private\|shared`. |
| `explorations delete` *(write)* | DELETE | `/api/explorations/{id}` | Owner only. |
| `exploration-layouts get` | GET | `/api/exploration-layouts` | `?object-type-id=` — the effective layout (personal → global → built-in), its `source`, and the `available` choices. |
| `exploration-layouts set` *(write)* | PUT | `/api/exploration-layouts` | Body `{object_type_id, layout, scope}`; `scope=personal` (default) or `global` (needs `ontology:write`). This is how a type "opens the way I left it". `--column` sets the Results table's columns; `--perspective` which view it opens on. |
| `knowledge-extractor profiles list` | GET | `/api/knowledge-extractor/profiles` | Extraction profiles with latest run, pending and issue counts. |
| `knowledge-extractor profiles get` | GET | `/api/knowledge-extractor/profiles/{id}` | One profile (mapping + version). |
| `knowledge-extractor profiles create` *(write)* | POST | `/api/knowledge-extractor/profiles` | Body `{name, description?, source_kind, source_channel_id, model_id?, mapping}` — `mapping` is the JSON of object/link/action mappings (`--mapping` or `--mapping-file`). |
| `knowledge-extractor profiles update` *(write)* | PUT | `/api/knowledge-extractor/profiles/{id}` | Partial update; saving bumps `version`. |
| `knowledge-extractor profiles delete` *(write)* | DELETE | `/api/knowledge-extractor/profiles/{id}` | Runs and source records are kept. |
| `knowledge-extractor run` *(write)* | POST | `/api/knowledge-extractor/profiles/{id}/runs` | Body `{mode:"all"}` or `{mode:"selected", source_ids:[…]}` (`--all` or repeatable `--doc`). |
| `knowledge-extractor runs list` | GET | `/api/knowledge-extractor/profiles/{profile}/runs` | Run summaries. |
| `knowledge-extractor runs get` | GET | `/api/knowledge-extractor/runs/{id}` | Run detail + items (sources the caller may read). |
| `knowledge-extractor runs apply` *(write)* | POST | `/api/knowledge-extractor/runs/{id}/apply` | Apply accepted candidates (objects/links via write services, actions via Action execution); needs `ontology:write`. |
| `knowledge-extractor runs revert` *(write)* | POST | `/api/knowledge-extractor/runs/{id}/revert` | Revert what the run applied; modified/function-webhook items are reported, not reverted. |
| `knowledge-extractor candidates list` | GET | `/api/knowledge-extractor/runs/{run_id}/candidates` | Filters: `--status`, `--kind`, `--issues`, `--source`, `--run-item-id`, `--limit`, `--offset`. Candidates from sources the caller cannot read are omitted. |
| `knowledge-extractor candidates get` | GET | `/api/knowledge-extractor/candidates/{id}` | Detail: evidence, checks, history, decision. |
| `knowledge-extractor candidates revise` *(write)* | PUT | `/api/knowledge-extractor/candidates/{id}` | Revise values (`--data` or repeatable `--set key=value`), link endpoints (`--source-ref`/`--target-ref` JSON) or `--action-target` JSON; re-runs checks. |
| `knowledge-extractor candidates decide` *(write)* | POST | `/api/knowledge-extractor/candidates/{id}/decision` | Body `{action: accept|reject, reason?, scope?, override?, override_reason?}` — override is required when a check fails. |
| `knowledge-extractor sources` | GET | `/api/knowledge-extractor/sources?target_kind=&target_type_id=&target_id=` | Provenance of an object or link, filtered by source-document read access. |
| `metrics list` | GET | `/api/metrics` | Metrics; optional `?semantic_model_id=` / `?base_dataset_id=`. |
| `metrics add` *(write)* | POST | `/api/metrics` | Body `{name, semantic_model_id, base_dataset_id, additivity, expression:{dialects:{ANSI_SQL}}, datatype?, filters?, joins?, time_dimension?, ai_context?}`. `additivity ∈ additive\|non_additive` (a ratio/rate/price is `non_additive`); `expression` is an aggregate SQL fragment (Ossie); the base dataset must be in the model's scope; `time_dimension` names the model field that carries the period. |
| `metrics compute` | GET | `/api/metrics/{metric_id}/compute` | Runs the metric **read-only** (statement timeout + row cap); records a run. |
| `metrics runs` | GET | `/api/metrics/{metric_id}/runs` | Recent executions (audit). |
| `metrics delete` *(write)* | DELETE | `/api/metrics/{metric_id}` | |
| `metric-rules list` | GET | `/api/metric-rules` | Reconciliation rules; optional `?metric_id=`. |
| `metric-rules get` | GET | `/api/metric-rules/{rule_id}` | One rule, with `run_params` described (what 运行 will ask for). `--id` is the rule's **id**, not its slug. |
| `metric-rules add` *(write)* | POST | `/api/metric-rules` | Body `{name, metric_id, condition\|identities, severity?, conclusion?, suggestion?, owner?, rule_id?, status?, group_by?, run_params?}`. Exactly one of `condition` (threshold) / `identities` (指标勾稽) — see [rules-authoring.md](rules-authoring.md). |
| `metric-rules update` *(write)* | PATCH | `/api/metric-rules/{rule_id}` | `--id` addresses the rule, `--new-rule-id` renames its slug; partial otherwise. Every accepted change bumps `version`. |
| `metric-rules delete` *(write)* | DELETE | `/api/metric-rules/{rule_id}` | Deletes its alerts too (FK cascade). |
| `metric-rules evaluate` | POST | `/api/metric-rules/{rule_id}/evaluate` | Body `{dry_run, values}` — run one rule for a period/scope; `--simulate` computes verdicts without publishing. |
| `metric-rules evaluate-all` | POST | `/api/metric-rules/evaluate` | Body `{metric_id?, values}` — every active rule, or one metric's. |
| `metric-rules events` | GET | `/api/metric-rules/{rule_id}/events` | A rule's alerts (`?status=`, `?limit=`, `?offset=`). |
| `metric-events list` | GET | `/api/metric-events` | Alerts, newest first (`?metric_id=`, `?rule_id=`, `?status=open\|dismissed\|resolved`, `?severity=P0\|P1\|P2`, `?open_only=true`). |
| `metric-events summary` | GET | `/api/metric-events/summary` | Open/total alerts per metric — one call for a list page's badges. |
| `metric-events patch` *(write)* | PATCH | `/api/metric-events/{event_id}` | Body `{status?, assignee?, note?}` — resolve / dismiss / reopen / assign an alert. |
| `semantic-models get` | GET | `/api/semantic-models/{id}` | One model's scope (datasets) + `ai_context` — the full record, not the list summary. |
| `semantic-models list` | GET | `/api/semantic-models` | Named semantic models (scope = dataset ids). |
| `semantic-models add` *(write)* | POST | `/api/semantic-models` | Body `{name, dataset_ids, description?}`. |
| `semantic-models export` | GET | `/api/semantic-models/{id}/export` | Ossie document for one model (`?format=json|yaml`). |
| `semantic-models import` *(write)* | POST | `/api/semantic-models/import` | Upsert a model (+ metrics/queries) from an Ossie document. |
| `semantic-models fields list` | GET | `/api/semantic-models/{id}/fields` | Model-scoped fields (column ref / expression + role). |
| `semantic-models fields add` *(write)* | POST | `/api/semantic-models/{id}/fields` | Body `{dataset_id, name, column_name?\|expression?, datatype?, label?, description?, dimension?, ai_context?}`. `dimension` is an **override only**: `{"is_time": false}` keeps a temporal column off this model's time axis; omit it to follow the column. The time role itself lives on the **column** (`datasets column-description --time-format`), not here. |
| `semantic-models fields delete` *(write)* | DELETE | `/api/semantic-models/{id}/fields/{field_id}` | |
| `semantic-models query` | POST | `/api/semantic-models/{id}/query` | Body `{metric, group_by:[{field, granularity?}], filters:[{field, op, value}], order_by:[{field, direction}], limit?}` — one ad-hoc question of a model (read-only, capped, audited); returns `{sql, columns, rows, row_count, capped, duration_ms}`. Failures carry `{code, message, kind}`. |
| `stories list` | GET | `/api/stories` | Data Insights **stories**: a document of **findings**, each with its own source — see [stories.md](stories.md). |
| `stories get` | GET | `/api/stories/{id}` | |
| `stories create` *(write)* | POST | `/api/stories` | Body `{name, question?, narrative?, findings?}`. `--findings-file` is `[{title?, insight?, dataset_id\|semantic_model_id, query, chart?}]` — **every finding names its own source**, so one story can mix a model and a dataset. |
| `stories update` *(write)* | PUT | `/api/stories/{id}` | Same fields as create (omit what you keep). |
| `stories run` *(write)* | POST | `/api/stories/{id}/run` | Runs every finding against **its own** source and keeps the results; a failing finding stores its classified reason and the rest still run. |
| `stories delete` *(write)* | DELETE | `/api/stories/{id}` | |
| `connectors kinds` | GET | `/api/connectors/kinds` | |
| `connectors list` | GET | `/api/connectors` | |
| `connectors get` | GET | `/api/connectors/{id}` | |
| `connectors create` *(write)* | POST | `/api/connectors` | Secrets masked in dry-run. |
| `connectors update` *(write)* | PUT | `/api/connectors/{id}` | Secrets masked in dry-run. |
| `connectors sync` *(write)* | POST | `/api/connectors/{id}/sync` | Returns `{job_id}` — poll with `jobs get`. |
| `connectors provision-dataset` *(write)* | POST | `/api/connectors/provision-dataset` | |
| `connectors probe` *(write)* | POST | `/api/connectors/{id}/probe` | Tushare live probe; no dataset writes. |
| `connectors search` *(write)* | POST | `/api/connectors/{id}/search` | search_tool kinds. |
| `jobs list` | GET | `/api/jobs` | Optional filters: `document_id`, `knowledge_base_id`, `connector_id`, `status`, `search`, `limit`, `offset`. |
| `jobs get` | GET | `/api/jobs/{id}` | Detail including events / worker_log. |
| `jobs retry` *(write)* | POST | `/api/jobs/{id}/retry` | |

### Workforce

| CLI | Method | Path | Notes |
|---|---|---|---|
| `workforce agents list` | GET | `/api/workforce/agents` | `--limit`, `--offset`. Owner-scoped; admins see all. |
| `workforce agents get` | GET | `/api/workforce/agents/{id}` | Detail incl. knowledge / model / group bindings. |
| `workforce agents pause` *(write)* | POST | `/api/workforce/agents/{id}/pause` | Keeps config and keys; callers get 503 + the paused message. |
| `workforce agents resume` *(write)* | POST | `/api/workforce/agents/{id}/resume` | |
| `workforce usage` | GET | `/api/workforce/operations/usage` | Per agent: calls/failures over `activity_window_days`, all-time votes. Its own route — the numbers read `audit_events`, so `/agents` does not carry them. |
| `workforce issues list` | GET | `/api/workforce/issues` | `--status open\|resolved\|ignored\|all`, `--kind`, `--agent`. Response carries `counts` per status. |
| `workforce issues get` | GET | `/api/workforce/issues?status=all` | No single-item route: the command picks the id out of the listing. |
| `workforce issues resolve` *(write)* | PATCH | `/api/workforce/issues/{id}` | `{"status":"resolved","resolution":"…"}` — the API refuses a resolution-less close. |
| `workforce issues ignore` *(write)* | PATCH | `/api/workforce/issues/{id}` | `{"status":"ignored"}`; a reason is optional. |
| `workforce issues reopen` *(write)* | PATCH | `/api/workforce/issues/{id}` | `{"status":"open"}`. |
| `workforce feedback` *(write)* | POST | `/api/workforce/agents/{id}/feedback` | `{message_id, conversation_id?, vote: up\|down\|null}`. One row per reader per answer; `--vote clear` sends `null`. |

### Comments / media

| CLI | Method | Path | Notes |
|---|---|---|---|
| `comments list` | GET | `/api/comments` | Query `resource_type`, `resource_id`. |
| `comments create` *(write)* | POST | `/api/comments` | Body `{resource_type, resource_id, body, rank}`. |
| `comments reply` *(write)* | POST | `/api/comments/{id}/replies` | Body `{body}`. |
| `comments update` *(write)* | PATCH | `/api/comments/{id}` | Partial `{body?, rank?}`. |
| `comments delete` *(write)* | DELETE | `/api/comments/{id}` | |
| `media-channels list` | GET | `/api/media-channels` | |
| `media-channels create` *(write)* | POST | `/api/media-channels` | Body `{name, description?, parent_id?, sort_order?}`. |
| `media-channels update` *(write)* | PUT | `/api/media-channels/{id}` | Partial fields. |
| `media-channels delete` *(write)* | DELETE | `/api/media-channels/{id}` | Empty channel only. |
| `media list` | GET | `/api/media` | Optional `channel_id`, `media_kind`, `search`. |
| `media get` | GET | `/api/media/{id}` | |
| `media upload` *(write)* | POST multipart | `/api/media/upload` | Fields: `file`, `channel_id`, optional `title` / `description`. |
| `media generate` *(write)* | POST | `/api/media/generate` | Returns a job — poll with `jobs get`. |
| `media patch` *(write)* | PATCH | `/api/media/{id}` | Partial metadata. |
| `media delete` *(write)* | DELETE | `/api/media/{id}` | |

### Knowledge map (`knowledge-map`)

Requires **`knowledge_map:read`** (tree, link list) and **`knowledge_map:write`** (mutations) when the server enforces permissions.

| CLI | Method | Path | Body / params |
|---|---|---|---|
| `knowledge-map nodes tree` | GET | `/api/knowledge-map/nodes/tree` | Nested nodes with `link_count` per node. |
| `knowledge-map nodes create` *(write)* | POST | `/api/knowledge-map/nodes` | Body `{name, parent_id?, description?, sort_order?}`. |
| `knowledge-map nodes patch` *(write)* | PATCH | `/api/knowledge-map/nodes/{id}` | Partial: `name`, `description`, `sort_order`, `parent_id`; `--clear-parent` sends `parent_id: null`. Empty patch exits 2. |
| `knowledge-map nodes delete` *(write)* | DELETE | `/api/knowledge-map/nodes/{id}` | 204. |
| `knowledge-map resource-links list` | GET | `/api/knowledge-map/resource-links` | All mappings; filter with `jq` if needed. |
| `knowledge-map resource-links put` *(write)* | PUT | `/api/knowledge-map/resource-links` | Body `{knowledge_map_node_id, resource_type, resource_id}`. `resource_type ∈ {document_channel, article_channel, wiki_space}`. |
| `knowledge-map resource-links delete` *(write)* | DELETE | `/api/knowledge-map/resource-links` | Query `resource_type`, `resource_id`. 204. |

### Evaluation

| CLI | Method | Path | Notes |
|---|---|---|---|
| `evaluations list` | GET | `/api/evaluations` | Optional query `knowledge_base_id`. |
| `evaluations create` | POST | `/api/evaluations` | Body `{name, knowledge_base_id, description?, wiki_space_id?}`. Optional wiki link enables **`wiki_content_coverage`** runs. |
| `evaluations update` | PUT | `/api/evaluations/{id}` | Partial body: `name`, `description`, `knowledge_base_id`, `wiki_space_id`, or clear wiki link (`wiki_space_id: null` via `--clear-wiki-space`). Keeps the same id and run history. |
| `evaluations get` | GET | `/api/evaluations/{id}` | Includes stats. |
| `evaluations items list` | GET | `/api/evaluations/{id}/items` | Paginated. Each item is `{topic, query, expected_answer}`. |
| `evaluations items add` | POST | `/api/evaluations/{id}/items` | Body `{query, expected_answer, topic?, sort_order?}`. |
| `evaluations items update` | PUT | `/api/evaluations/{id}/items/{item_id}` | Partial: `query`, `expected_answer`, `topic`, `sort_order`. |
| `evaluations items delete` | DELETE | `/api/evaluations/{id}/items/{item_id}` | 204. |
| `evaluations run` | POST | `/api/evaluations/{id}/run` | Body optionally `{evaluation_type: "search_retrieval"\|"qa_answer"\|"wiki_content_coverage"}` (default `search_retrieval`). `wiki_content_coverage` requires a linked `wiki_space_id`. |
| `evaluations runs list` | GET | `/api/evaluations/{evaluation_id}/runs` | Paginated. |
| `evaluations runs get` | GET | `/api/evaluations/{evaluation_id}/runs/{run_id}` | Full run with per-item results. |
| `evaluations runs compare` | GET | `/api/evaluations/{evaluation_id}/runs/compare?run_a=&run_b=` | Returns per-metric diffs between two runs. |

### Chamber apps — chamber

| CLI | Method | Path | Notes |
|---|---|---|---|
| `chamber list` | GET | `/api/chamber/apps` | Chamber apps only. |
| `chamber get` | GET | `/api/chamber/apps/{id}` | One app (its binding, stale flag, owner). |
| `chamber create` *(write)* | POST | `/api/chamber/apps` | Requires `bindings.k8s`. Registration is the only state — there is no publish step. Prefer `kubernetes register-app`. |
| `chamber patch` *(write)* | PATCH | `/api/chamber/apps/{id}` | Metadata / `bindings.k8s`. |
| `chamber delete` *(write)* | DELETE | `/api/chamber/apps/{id}` | |

### Kubernetes (`console:kubernetes`)

Kubeconfig is never returned. Register clusters in Console, not via this CLI.

| CLI | Method | Path | Notes |
|---|---|---|---|
| `kubernetes clusters list` | GET | `/api/kubernetes-clusters` | Metadata only. |
| `kubernetes clusters get` | GET | `/api/kubernetes-clusters/{id}` | |
| `kubernetes namespaces` | GET | `/api/kubernetes-clusters/{id}/namespaces` | `--cluster-id`. |
| `kubernetes deployments` | GET | `/api/kubernetes-clusters/{id}/deployments` | Optional `--namespace`. |
| `kubernetes pods` | GET | `/api/kubernetes-clusters/{id}/pods` | Optional `--namespace`. |
| `kubernetes services` | GET | `/api/kubernetes-clusters/{id}/services` | Optional `--namespace`. |
| `kubernetes logs` | GET | `/api/kubernetes-clusters/{id}/pods/{pod}/logs` | `--pod`, optional `--namespace`, `--tail`, `--container`, `--out`. |
| `kubernetes apply` *(write)* | POST | `/api/kubernetes-clusters/{id}/apply` | Body `{yaml, namespace?}`. Kinds: Deployment, Service, Pod, ConfigMap. |
| `kubernetes delete` *(write)* | POST | `/api/kubernetes-clusters/{id}/delete` | Body `{kind, name, namespace?}`. |
| `kubernetes register-app` *(write)* | POST | `/api/chamber/apps` | `template_id=module` + `bindings.k8s`. Also needs `ontology:write`. |
| `kubernetes secrets` | GET | `/api/kubernetes-clusters/{id}/secrets` | Keys only; values never returned. |
| `kubernetes configmaps` | GET | `/api/kubernetes-clusters/{id}/configmaps` | Includes data values. |
| `kubernetes env` | GET | `/api/kubernetes-clusters/{id}/deployments/{name}/env` | `--deployment`; secret refs unresolved. |
| `kubernetes dev-sync` *(write)* | POST | `/api/projects/{project_id}/kubernetes/dev-sync` | Needs `projects:write` + `console:kubernetes`. Packs project subtree into Deployment Pod. |

## Errors

The CLI surfaces non-2xx responses as:

```
HTTP <status>
<body, JSON-pretty-printed if parseable>
```

…and exits 1. Common cases:

- **401** — invalid or revoked API key. Mint a new key in Settings → API keys.
- **403** — endpoint requires a permission your account doesn't have (e.g. `wikis:write`). Server returns `{detail: "..."}`.
- **404** — resource does not exist *or* is filtered by your data-scope. The skill cannot tell these apart from the response.
- **422** — pydantic validation error; check argument shapes.
- **502** — upstream LLM or Neo4j failure (mostly seen on `ontology *` and `kb ask`).

For authoritative tables and extra routes this skill does not wrap (Console admin, feature toggles, schedules hub, Project Agent chat), see the **openKMS monorepo** file `docs/features/api-reference.md` (not present in `~/.claude/skills` / Agents zip installs — use this REFERENCE + `chamber --help` / group `--help` instead).
