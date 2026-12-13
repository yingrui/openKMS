# Ant Group SPG & KAG (knowledge graph tools) — research

Research note on Ant Group's knowledge-graph stack: **OpenSPG** (the SPG engine), **KAG**
(LLM + graph reasoning), and the surrounding tools. Fetched from GitHub READMEs
(`OpenSPG/openspg`, `OpenSPG/KAG`, `TuGraph-family/tugraph-db`) and the SPG white paper page,
2026-11.

**Why it matters:** Ant's SPG framework is the industrialised answer to the same questions openKMS
has been circling — ontology semantics, rule/reasoning language, knowledge construction, and LLM
grounding. It is the only production-validated reference that splits these the way openKMS needs to.

---

## 1. One-sentence verdict

**Ant solves the whole problem — schema, construction, rules, LLM fusion — and it explicitly
abandons OWL.** openKMS should take SPG's *layering* and each layer's *shape*, but drop SPG's
*weight* (it targets enterprises with a graph team; openKMS targets people who know the business
but not the modelling).

---

## 2. The stack at a glance

| Project | Stars | Language | Role |
|---|---|---|---|
| `OpenSPG/openspg` | 2.3k | Java | SPG engine (Ant + OpenKG), Apache-2.0 |
| `OpenSPG/KAG` | 9.2k | Python | LLM + graph reasoning/retrieval (Knowledge Augmented Generation) |
| `TuGraph-family/tugraph-db` | 1.8k | C++ | Graph database |
| `OpenSPG/OneKE` | 56 | — | LLM knowledge-extraction framework |
| `TuGraph-family/chat2graph` | 433 | Python | Graph-native agentic system |

---

## 3. The founding decision: SPG abandons OWL

From `openspg/README.md`:

> "SPG (Semantic-enhanced Programmable Graph) ... creatively integrates **LPG structural and RDF
> semantic**, which **overcomes the problem that RDF/OWL semantic complexity cannot be industrially
> landed**, and fully inherits the advantages of LPG structural simplicity and compatibility with
> big data system."

This is the same conclusion openKMS reached through discussion: **RDF/OWL reasoning cannot be
industrialised; what survives is a property graph with an explicit semantic layer on top.** Ant
spent years of financial-scenario practice arriving here; openKMS does not need to re-derive it.

---

## 4. SPG's four components, mapped to openKMS

| SPG component | What it does | openKMS mapping |
|---|---|---|
| **SPG-Schema** | Semantic modelling: subject / evolutionary / predicate models | Ontology types + axioms (the "shape of the semantic layer") — lives in Ontology Manager |
| **SPG-Builder** | Knowledge construction: entity linking, concept standardisation, entity normalisation | **The missing "process of definition"** — the construction tool openKMS lacks |
| **SPG-Reasoner** | Logical-rule reasoning via **KGDSL** | The business-rules app openKMS is about to build |
| **KNext** | Programmable framework; isolates engine from business logic | *(none — this is exactly the weight openKMS drops)* |
| **KAG** | LLM + graph: logical-form-guided hybrid reasoning | **Not built** — workforce agents already do this (KB search + run_cypher + semantic model + agent loop). Borrow only its insight: rules are grounding for the LLM, not execution |

The notable one is **SPG-Builder being a first-class component**. Ant treats knowledge
*construction* (entity linking, concept standardisation, normalisation) as one of four pillars —
not as an afterthought of the editor. This confirms the earlier finding that openKMS's biggest gap
is the *process* of definition, not the *management* of definitions.

---

## 5. Rules: KGDSL, not a form, not code

From `openspg/README_cn.md`:

> "抽象了 KGDSL (Knowledge Graph Domain Specific Language)，为逻辑规则提供**可编程的符号化表示**。
> 以机器可理解的符号表示支持下游规则推理、神经/符号融合学习、KG2Prompt 联动 LLM 知识抽取/知识推理等。
> 通过**谓词语义和逻辑规则**来定义知识之间的依赖和传递。"

The rules are a *programmable symbolic representation* (a DSL), consumed by four downstreams:
rule inference, neural/symbolic fusion, KG2Prompt (feeding the LLM), and knowledge extraction.

This corrects openKMS's earlier either/or. There are three tiers, not two:

| Tier | Who writes | Expressivity | Control |
|---|---|---|---|
| Condition builder (fields + operators + values) | business users | weak | strong |
| **KGDSL-style DSL (predicates + dependency)** | rule authors | **medium** | medium |
| Function code | engineers | strong | weak |

Ant generalised only the middle tier. The key insight: **rules must be machine-readable symbols,
not prose and not code** — because they are *fed to* downstreams (LLM, symbolic reasoner), not just
executed.

---

## 6. KAG: the cognitive / Q&A surface

From `KAG/README.md`:

> "KAG is a logical form-guided reasoning and retrieval framework based on OpenSPG engine and
> LLMs ... It can effectively overcome the shortcomings of the traditional RAG vector similarity
> calculation model."

Core features:

- Knowledge-and-chunk mutual indexing (graph structure ↔ original text blocks)
- Conceptual-semantic alignment to suppress OpenIE noise
- **Schema-constrained knowledge construction**
- **Logical-form-guided hybrid reasoning**: three operators — *planning, reasoning, retrieval* —
  turn a natural-language question into a mixed language+symbol solving process that fuses
  retrieval, KG reasoning, linguistic reasoning, and numerical computation.

This is the industrial realisation of openKMS's "cognitive face" (axioms as AI context): schema and
rules exist not to execute, but to **ground the LLM's reasoning**.

---

## 7. Implications for openKMS

1. **Confirmed: drop the OWL reasoner.** Ant says so in its founding statement.
2. **Corrected: rules need three tiers, not a binary form-vs-code.** The DSL tier is the valuable
   one — machine-readable, programmable, but not arbitrary code.
3. **The construction tool is a first-class product, not an editor add-on.** SPG-Builder is half
   of the value.
4. **Watch the weight.** SPG ships Schema + Builder + Reasoner + KNext + cloud adaptation. openKMS
   should take the layering and the shapes, drop KNext and the pluggable-engine layer — its users
   are not graph engineers.

---

## Appendix: key quotes (verbatim)

- "overcomes the problem that RDF/OWL semantic complexity cannot be industrially landed" — `openspg/README.md`
- "为逻辑规则提供可编程的符号化表示" — `openspg/README_cn.md` (SPG-Reasoner)
- "logical form-guided reasoning and retrieval ... overcomes the shortcomings of the traditional RAG" — `KAG/README.md`
- "实体链指、概念标化和实体归一" — `openspg/README_cn.md` (SPG-Builder)
