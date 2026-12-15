# Ontology Rules

A rule is a business judgement stored as data: *a transaction belongs to a portfolio with at least one
holding*, *a policy with no underwriting record needs review*. Evaluating a rule writes one property on
the objects that match — the value the rule decides, plus the evidence for it.

It is the third surface of the ontology layer:

| Surface | Question it answers |
|---|---|
| **Ontology Manager** | What is this type, and what may its objects look like? |
| **Object Explorer** | What objects are there? |
| **Ontology Rules** | Which objects does this judgement apply to? |

Route `/ontology-rules`. Backend area `backend/app/services/ontology_rules/`, table `ontology_rules`.

---

## What a rule is

| Field | Meaning |
|---|---|
| `scope_type_id` | The object type whose instances are checked — **and its subtypes**: naming a parent means the family, so a rule on `保险产品` also covers `重疾险`. Permissions follow it |
| `product` | **Two**: `derive_property` writes a property on every matching object; `filter` (shown in the UI as a *saved condition*) keeps a condition under a name and writes nothing. Nothing else is accepted — an earlier sketch named `violation` / `flag`, which were never built |
| `target_property` + `outcomes` | For `derive_property`: the property to write, and the ordered outcomes that decide its value |
| `condition` | For `filter`: the condition it names. A rule carries one or the other, never both |
| `owner`, `version`, `effective_from` | Who is responsible; an edit bumps the version; a future `effective_from` means "declared, not yet in effect" — evaluation skips it instead of guessing |

### The condition, in five shapes

```json
{"match": "all", "conditions": [
  {"kind": "field", "field": "客户等级", "op": "=", "value": "VIP"},
  {"kind": "exists", "link": "覆盖"},
  {"kind": "aggregate", "link": "投保",
   "where": {"field": "状态", "op": "=", "value": "在售"},
   "agg": "count", "op": ">=", "value": 3}
]}
```

- **`field`** — compare a property of the object itself
- **`exists`** — one hop along a link type, optionally filtered
- **`aggregate`** — `count` or `sum` over one hop, optionally filtered (`where`)
- **`path`** — the same aggregate over a **chain of 1–4 hops**, each with its own optional filter
- **`traverse`** — the same aggregate over **1–3 hops of one composable relation** (`*1..N`)

### More than one hop

Two shapes cover it, because the two questions are different:

| Question | Shape | Cap |
|---|---|---|
| "through this specific path" | `path` — an explicit chain of links | **4** |
| "anywhere up to N layers of this relation" | `traverse` — one composable relation, `*1..N` | **3** |

```json
{"kind": "path",
 "hops": [
   {"link": "lineOfScenario", "where": {"field": "is_selected", "op": "=", "value": true}},
   {"link": "allocates", "where": {"field": "active", "op": "=", "value": true}}
 ],
 "agg": "count", "op": ">=", "value": 1}
{"kind": "traverse", "link": "supplies", "maxHops": 3, "agg": "count", "op": ">=", "value": 1}
```

`traverse` compiles to `[(n)-[:supplies*1..3]->(m:Supplier) | m]`, and requires the relation to be declared
composable. A chain is a fixed pattern (every link and its type known), so it may be longer than a
variable-length walk, which multiplies by fan-out per hop.

**A filter on each hop.** A search-around filters at every step, not only at the far end — "a line whose
scenario is selected, allocated to a distributor that is active". Each hop is `{link, where?}`, and the
predicates land in one `WHERE` inside the same pattern comprehension, each over that hop's own node:

```cypher
size([(n)-[:lineOfScenario]->(h0:AllocationScenario)-[:allocates]->(h1:Distributor)
      WHERE (h0.is_selected = $p0) AND (h1.active = $p1) | h1]) >= $p2
```

A relation may be repeated in a chain only when it is declared composable.
- **The chain has to connect**: link 2 must start where link 1 ends. The compiler knows each link's source and
  target type and refuses a chain that cannot join, instead of returning a silent zero.
- **Repeating one relation requires `is_transitive`.** `A supplies B supplies C` is a reading of the model, so
  the declaration is what permits it; `manages manages` without it is refused. This is the flag's real
  consumer — before this, it was only a hint in an agent's brief.
- `where` filters the **far end** of the chain; `count` counts that end, `sum` totals one of its properties.
- Compiled to one pattern comprehension: `size([(n)-[:a]->(h0:L1)-[:b]->(h1:L2) WHERE … | h1]) >= 3`.

### Values by condition: one property, several values

A single condition writes one value, which is a flag. A classification needs several:

```json
{"target_property": "pnl_outcome",
 "outcomes": [
   {"when": {"conditions": [{"kind": "field", "field": "realized_pnl", "op": ">=", "value": 40000}]}, "value": "large"},
   {"when": {"conditions": [{"kind": "field", "field": "realized_pnl", "op": ">=", "value": 30000}]}, "value": "medium"},
   {"when": {"conditions": [{"kind": "field", "field": "realized_pnl", "op": ">=", "value": 20000}]}, "value": "small"}
 ]}
```

- **First match wins**, so the order is the rule: `>= 40000` must be tried before `>= 20000`.
- **No outcome holds** → the property is removed, the same way a flag's value is removed when its condition stops
  holding.
- The outcomes are compiled into one `CASE` expression, so a classification is still **one pass**, not one query per
  outcome, and the evidence shown is the winning outcome's own.
- A property is still owned by one rule (unique `(scope_type_id, target_property)`), so two rules cannot write
  conflicting values into the same classification.

No nesting, no multi-hop, no user-written query text. That is what makes a rule's cost knowable before it
runs: the compiler (`services/ontology_rules/condition.py`) rejects an unknown link, property, operator
or aggregate when the rule is **saved**, so a rule that cannot run is never stored as if it could.
Values travel as Cypher parameters; names are backtick-quoted and validated, because the compiler is the
only thing between a form and a query string.

---

## What evaluating does

```
evaluate(rule):
  scope instances  →  compile condition  →  per instance: match?
  match    → SET n.<property> = <value>
              SET n.<property>__derived = '{"by":"rule:<id>@v<n>","from":[…],"at":…}'
  no match → REMOVE both, but only when this rule wrote them
```

Two properties, not one: **the value must be a native property** so charts, filters and `run_cypher` can
use it, and **the evidence is a JSON string** because a Neo4j property cannot hold a map (the first live
run failed with exactly that error). Both are written and removed together, in one transaction.

- **Recompute, do not increment.** A value that stops matching has to disappear; otherwise a lapsed
  customer keeps a "high value" label forever.
- **A rule only clears what it wrote.** A hand-entered value, or another rule's, is left alone.
- **A rule never deletes an instance** and never touches another property.

### The property is declared on the type

A rule that writes `tier` declares `tier` on the scope type, marked `derived: true`. Without that
declaration the value is invisible where it matters most: the Explorer's filter list is built from the
declared properties, so nobody could filter by what the rule produced. The declaration belongs to the
rule — removed when the rule is deleted — and a rule **refuses** to take over a property somebody
declared by hand (**409**), since the next evaluation would start overwriting it.

---

## Using the rules

**Object Explorer.** The derived property is a native property of the type, so it appears in the filter
list and can be used in a saved exploration like any other field.

**Workforce agents.** Active rules on the types an agent is bound to (through its ontology groups, including
subtypes) are part of its `bound_data` prompt section:

```
Rules already computed on these objects — read the property, do not recompute it:
- 高价值组合: `tier` = '高价值' — 投保 count >= 1
```

and the link types declared composable are named too, so the agent knows a relation may be walked more than
one hop instead of stopping at the first neighbour:

```
Composable links — these carry through a chain: `allocates`
```

An agent that does not know a rule exists re-derives its value, and two places computing one number
eventually disagree.

---

## Applying a rule

The Results tab is the rule *applied*, not described — which objects it picks, why each one was picked, and the
two ways to act on it.

1. **What the rule selects** — a star drawn from the rule's own evidence: the linked objects in the middle
   (`Portfolio`), the objects it marks on the ring, one edge per hop with the relation's name on hover. A
   force layout was tried first and threw the shape away: 38 matches sharing one portfolio have no tension
   between them, so they pile up. A rule condition is one hop; drawing the star is both truthful and legible.
   A rule with no hop has nothing to draw, and the panel says so instead of "nothing matched".
2. **Objects** — the matched objects with the evidence behind each match, capped for reading. For a rule with a
   hop the evidence is the linked object ("`ofPortfolio → b10f…`"); for one that compares the object's own
   properties it is the value that satisfied the condition ("`realized_pnl = 57959.39`"), which is why the
   matches call returns both `fields` and `from`.
3. **Use it** — for a derived property, a link that opens Object Explorer already filtered to
   `property = value` (`/object-explorer/explorations/{typeId}?f=property:eq:value`), plus the same path in
   words for a reader who is already there: *Object Explorer → the type → Add condition → the property →
   the value*. The property is labelled **(derived)** in the picker, because a reader who does not know the
   value was computed by a rule has no reason to trust it. For a saved condition nothing is written, so there
   is no property to filter on: the panel says that, and that Results lists the objects the condition matches.
   Both name the agent contract — the value is already computed (or the condition is already defined), so an
   agent reads it instead of recalculating.

`GET /api/ontology-rules/{id}/matches` backs the first two. It writes nothing, so the same call serves a rule
that writes a property and one that only names a condition.

## Surfaces

| Route | What it shows |
|---|---|
| `/ontology-rules` | Rule list: name, type, product, property, matched count, owner, status |
| `/ontology-rules/new` | The form: name, description, scope type, property, value, condition |
| `/ontology-rules/{id}` | Overview (the same form) |
| `/ontology-rules/{id}/results` | Last evaluation, the matched objects (after running one in this session), and **Preview change** — what the unsaved condition would add or remove |

**Deleting** a rule removes the values it wrote and the property declaration it added; there is no "retire" —
a rule exists or it does not, and a half-present rule that maintains nothing reads as a fact. Deleting is the **Danger zone** at the bottom of the Overview — the same block the dataset settings page uses —
with a red `Delete` button that says what disappears, and it asks first.

---

## What it deliberately does not do

| Not done | Reason |
|---|---|
| Arbitrary expressions or code | A bounded form stays analysable, explainable and permission-checkable; the rest is a Function |
| Multi-hop or nested aggregates | The cost of a rule has to be knowable before it runs |
| Cascading rules (a rule reading another rule's output) | Chains are what makes rule engines unexplainable; if two rules need each other, they are one rule |
| Evaluation history | A single author does not need it; adding it without a second author would be a table nobody reads |
| A queue of violations | That is Kinetic-layer automation; the outcome of a rule stays on this page |

---

## Where it lives

| Part | Path |
|---|---|
| Model + migration | `backend/app/models/ontology_rule.py`, `alembic/versions/ort1rules_*` |
| Condition compiler | `backend/app/services/ontology_rules/condition.py` |
| Evaluation | `backend/app/services/ontology_rules/evaluate.py` |
| Derived-property declaration | `backend/app/services/ontology_rules/declaration.py` |
| API | `backend/app/api/ontology_rules.py` (`/api/ontology-rules`) |
| Frontend | `frontend/src/pages/ontology-rules/`, `frontend/src/data/ontologyRulesApi.ts` |
| Permission patterns | `permission_default_patterns.py` (`ontology:read` / `ontology:write`) + `ort2patterns` refresh migration |
