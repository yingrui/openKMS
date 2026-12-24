# Knowledge extraction products — what to borrow for Knowledge Extractor

Research note for the Knowledge Extractor design (`tmp/plan/knowledge-extractor.md`, local plan). Fetched
2026-12-24 from product documentation and READMEs (sources listed at the end). The question is narrow: how do
comparable products turn document/article content into governed objects and links **with a person defining,
reviewing and correcting** — and which of those behaviours belong in our first version.

**Related:** [Ontology](../features/ontology.md) · [Documents](../features/documents.md) ·
[Articles](../features/articles.md) · [Palantir LLM functions (AIP Logic)](palantir-llm-functions.md) ·
[Ant Group SPG & KAG](ant-spg-kag.md) · [Semantica vs openKMS](semantica_vs_openkms.md) ·
[RAGFlow vs openKMS](ragflow_vs_openkms.md)

---

## 1. The landscape in one table

| Product | Category | What it is | Closest to us in |
|---|---|---|---|
| **Palantir AIP Document Intelligence** | Document extraction strategy workbench | Configure extraction (chunking, OCR/VLM, prompt), run on a media set, preview per-document output, LLM-judge evaluation, deploy as Python transform/function | Configure → test on a set → preview → deploy; chunk preview; token/cost and quality evaluation |
| **Palantir AIP Logic + AIP Evals** | LLM function + evaluation | LLM functions propose Ontology edits; edits are **staged** and applied from an Action (Automate can auto-apply or stage for human review); Evals run edits in a **simulated** Ontology against custom evaluators | "LLM proposes, Action writes"; candidate layer = simulation; eval of edits |
| **Ant OpenSPG / OneKE** | Schema-guided KG extraction | Multi-agent extraction from text/PDF against a schema repository (NER/RE/EE/triples), modes, trajectory | Extraction constrained by a declared schema; visible intermediate trajectory |
| **OntoGPT** | Ontology-grounded extraction CLI/library | LLM extracts names; grounding done against real ontologies (never ask the model for identifiers); **SPIRES** walks a LinkML schema class by class to keep prompts small | Grounding not generation; schema-per-class prompting |
| **PoolParty / Graphwise** (Thesaurus Manager, Semantic Analytics/Extractor) | Taxonomy/ontology curation + text extraction | **Extraction Workbench** (test/configure on corpora), **Candidate Concepts** add/delete from text, disambiguation, LLM-suggested concepts accepted/edited/rejected, history & audit trail | Reviewable candidate concepts; human can add candidates; extraction workbench; audit trail |
| **TopQuadrant TQ Data Foundation / TopBraid EDG** | Governed ontology/taxonomy platform | AI suggests concepts and links; SMEs review, refine and **sign off**; SHACL validation rules; version history/time travel; drift detection proposes updates | Draft → authoritative sign-off; validation rules; drift over time; version history |
| **Cognite Data Fusion** (entity matching, contextualization approvals) | Industrial data contextualization | ML + rules match assets; **domain experts validate and fine-tune**; suggested contextualization links become **approvals** | Human validation of matches; approval as the write gate |
| **Neo4j Labs Knowledge Graph Builder** | Upload → LLM graph builder | Custom/existing schema, per-file graph preview, chat with metadata about sources, token usage tracking | Schema support per document; per-file preview; token tracking |
| **Zep Graphiti** | Temporal context graph for agents | Episodes as provenance; facts are **invalidated, not deleted** (bi-temporal); prescribed vs learned ontology; dedicated node/edge dedupe routes | Provenance as episodes; dedupe as a deliberate step; temporal truth rather than overwrite |
| **Microsoft GraphRAG** | Graph index for QA | LLM builds entity/relation graph + community summaries for retrieval; research project, maintenance mode | Mostly a contrast: retrieval index ≠ curated ontology |
| **Label Studio** | Data labeling / annotation | Review queues, pre-annotations from ML backend, active learning | Queue/annotation UX patterns; not a domain model |
| **Docugami** | Document AI → knowledge graphs | Per-document-type extraction (contracts, ACORD forms), document "knowledge graph" | Per-type document extraction templates; little public detail on curation |

---

## 2. What we take (and what it changes in our design)

### 2.1 Never ask the model for object ids (OntoGPT)

OntoGPT's core rule: ask the LLM for **names/values**, not identifiers; ground names against the real
ontology and mark what cannot be grounded instead of inventing it.

**Change in our design:** the LLM must not return `target_id` or an existing object id. For links/actions
against existing objects it returns a name/key value; the **server** resolves it by key/display/search —
exact hit → resolved; ambiguous or none → candidate stays unresolved with a list of **possible matches**
for the reviewer (or `alignment` issue). The only trusted ids are object-labelled metadata fields.

### 2.2 Walk the schema per class, don't dump it all in one prompt (OntoGPT SPIRES)

A mapping with many types/fields makes one large JSON schema and dilutes the model's attention.

**Change:** generate the extraction schema and call **per mapped type** (one object type + its links and
actions referencing it) with only that class's fields; merge candidates afterwards. Keeps prompts small and
explains which type a bad output belongs to.

### 2.3 Extraction Workbench: test before running large (PoolParty; Palantir Document Intelligence)

Both have a workbench where you run a strategy on a small set, preview per-document output and chunking,
then widen. Palantir adds LLM-judge evaluations and token/cost metrics.

**Change:** add a cheap **试跑**: run on a chosen small set; run page shows per-document extraction trace
(chunks, quotes, token usage) so configuration mistakes are caught before a whole channel is processed.
Add per-item **token usage** (input/output) and show totals in the run summary — cost is part of the run
result. LLM-judge evaluation and golden sets are **later** (see §3).

### 2.4 The reviewer may add a candidate (PoolParty Candidate Concepts)

PoolParty lets a curator add or remove detected candidate concepts in the text — not only accept/reject.

**Change:** add `POST /runs/{id}/candidates` (manual candidate) and an "添加候选" action in the review
page: an object/link/action the model missed, created as `pending` with `source: manual`, optional quote
picked from the document text. Validation still runs; evidence rule is relaxed only for manual candidates
(a manual candidate with no quote is allowed, recorded as such).

### 2.5 Sign-off and an audit trail, not just a status bit (TopQuadrant; PoolParty)

Both keep **history**: who suggested, who edited, who signed off; PoolParty advertises full history/audit
and TQ "human approval turns the draft into governed authoritative context" plus version history and
time travel.

**Change:** candidates keep an append-only `history` array (revise / decide / override / apply / revert /
reopen with before/after and actor), not just the latest decision. The run's apply records who signed off.
Validation rules are documented as the run's "policy" so a decision can be read against the rules in force.

### 2.6 Drift: the source changed after the run (TopQuadrant; Graphiti)

TQ flags drift and proposes updates; Graphiti invalidates instead of deleting and keeps bi-temporal truth.

**Change (v1 minimal, rest later):** run item stores the source `content_sha256` (already in design);
when the source changed, the evidence warning says so. Later: a "source changed → new run proposed"
signal, and invalidation of superseded extracted values instead of silent overwrite.

### 2.7 Matches are validated by a person (Cognite)

Cognite's entity matching produces candidates (with ML similarity) and **domain experts validate and
fine-tune**; contextualization links are created as **approvals**.

**Change:** "possible matches" for unresolved link endpoints / action targets use a deterministic
keyword lookup over the type's display/search properties (no LLM similarity in v1); reviewer picks one.
This is the same gate as our "apply" — no auto-merge.

### 2.8 Edits stay behind Actions, staged (Palantir AIP Logic)

Already in our design: action candidates are applied through existing Action types and logged. The
research confirms it is the invariant to keep: **LLM output never writes directly; an Action writes.**

### 2.9 Provenance and dedupe are first-class steps (Graphiti; LLM Graph Builder)

Graphiti treats every ingested item as a provenance episode and runs node/edge dedupe explicitly; LLM Graph
Builder keeps per-file source metadata and lets you preview a single file's graph.

**Change:** already present (run items per source, `sources` table, per-document grouping in the queue).
Add to the UI: per-document preview of all candidates of that item (Palantir/Neo4j per-file preview).

---

## 3. What we deliberately do not take (yet)

| Product pattern | Why not now |
|---|---|
| Automatic apply / deploy to a pipeline (Palantir Document Intelligence deploy; AIP Logic Automate auto-apply) | Runs are manual in v1; auto-trigger and auto-apply need observed false-positive rates |
| LLM-judge evaluation of extraction quality (Palantir Document Intelligence) and golden-set evaluation of Ontology edits (AIP Evals) | Needs a test set and a product decision on quality claims; v1 has deterministic checks + accepted/rejected statistics (later: golden set + simulation eval) |
| Proposed new concepts/links and ontology modelling from the corpus (PoolParty Graph Modeling; TQ suggestions) | Type/link/action creation belongs to Ontology Manager; discovery is a separate feature |
| Learned ontology / LLM dedupe of entities (Graphiti) | Dedupe in v1 is deterministic (key / identity), ambiguity is resolved by the reviewer; no black-box merge |
| Bi-temporal invalidation (Graphiti) | Needs a history/claim model we do not have; v1 keeps runs and provenance immutable and never overwrites |
| Confidence scores / active-learning ordering (Label Studio) | Our extractor does not emit calibrated confidence; inventing one would be fake. Ordering is by issue first, then source |
| Disambiguation dictionaries and synonym governance (PoolParty) | That is ontology modelling (labels/synonyms), not extraction mapping |
| "Rejection becomes a rule" learning loop (PoolParty; TQ) | Rule persistence is deferred until repeated corrections are observed |

---

## 4. Resulting changes to the design

1. Prompt contract: no ids from the model; per-type schema walk; server grounding with possible matches.
2. Manual candidate creation (`POST /runs/{id}/candidates`, UI action).
3. Candidate `history` (append-only) in addition to `decision`; run apply records the signer.
4. Per-item token usage + run totals; run item `content_sha256` evidence warning.
5. Per-document preview view in the review page (all candidates of one source).
6. Later list gains: golden-set/simulation evaluation, drift proposal, auto-trigger, rule persistence.

---

## Sources fetched (2026-12-24)

- Palantir AIP Document Intelligence: [overview](https://www.palantir.com/docs/foundry/document-intelligence/overview/),
  [core concepts](https://www.palantir.com/docs/foundry/document-intelligence/core-concepts/)
- Palantir AIP Logic staged writes: <https://www.palantir.com/docs/foundry/logic/staged-writes> (summary in
  [palantir-llm-functions.md](palantir-llm-functions.md))
- Palantir AIP Evals — evaluation functions and Ontology edits:
  <https://www.palantir.com/docs/foundry/aip-evals/ontology-edits/>
- Neo4j Labs Knowledge Graph Builder: <https://github.com/neo4j-labs/llm-graph-builder>
- Zep Graphiti: <https://github.com/getzep/graphiti>
- Microsoft GraphRAG: <https://github.com/microsoft/graphrag>
- OpenSPG OneKE: <https://github.com/OpenSPG/OneKE>
- OntoGPT: <https://github.com/monarch-initiative/ontogpt>
- PoolParty / Graphwise Semantic Analytics & Thesaurus Manager: <https://www.poolparty.biz/>
- TopQuadrant TQ Data Foundation (TopBraid EDG successor): <https://www.topquadrant.com/>
- Cognite Data Fusion — entity matching, 3D contextualization approvals, AI document features:
  <https://docs.cognite.com/>
- Label Studio: <https://github.com/HumanSignal/label-studio>
- Docugami: <https://docugami.com/>
