# Object Explorer

`/object-explorer/explore` is the **object graph browser**: a canvas of object instances built by walking links from what is there (see [The object graph browser](#the-object-graph-browser)). What follows after that section describes the **Cypher console** — run read-only Cypher (or plain-language text-to-Cypher) against the configured **Neo4j** data source and inspect results as a list or graph. Its component (`ObjectExplorer.tsx`) is kept for the Cypher tab; the query params `?types=` / `?links=` / `?tab=cypher|natural` / `?q=` / `?view=list|graph` still restore its workspace.

Broader ontology schema, datasets, and indexing are documented in [Ontology — objects, links, datasets](ontology.md). This page focuses on **Graph view** behavior and implementation lessons.

## The object graph browser

A canvas of **object instances**, built incrementally: start from a searched object (or a type's first 20 instances),
select it, and use **Search Around** to add its neighbours. Files: `frontend/src/pages/object-explorer/graph/`
(`ObjectGraphBrowser.tsx`, `GraphCanvas.tsx`, `GraphLeftPanel.tsx`, `GraphToolbar.tsx`, `objectGraphModel.ts`).

| Area | What it does |
|---|---|
| **Layers** tab (left) | **Add object** opens the object search pop-up (`searchObjects`): picking one object puts it on the canvas (one object is a complete answer — no minimum); the empty canvas says "This graph is empty, add objects to get started" with the same button inline; recent objects (localStorage); the legend of what is on the canvas (objects per type, relations per link type); every object type with its instance count — click adds its first 20 instances |
| **Selection** tab (left) | the selected object's derived values with rule evidence (`ObjectDerivedFacts`) and its properties (`readableProps`); several selected → the list |
| **Toolbar** | `Search Around ▾`: a filter box, All linked objects, Shortest path (two selected), Links to objects on graph, then the adjacent types **grouped by object type** — one row when a type is reached by one relation (`AllocationScenario · via scenarioCycle · 42`), a type heading with a row per relation when several reach it (as Vertex's menu does); click expands a page. Plus layout select (force / hierarchy / radial), `Delete`, `Undo`/`Redo`, fit, clear |
| **Canvas** | object = type-coloured square (lucide `Box`, the same icon as the Object Type card) with the display value on a white chip below; selection = accent wash behind the node; link = curved arrow with its name on a pill at the midpoint. Derived value → a small dot on the square |
| **Status** | `X objects · Y relations` |
| **Panel** | The left panel sits in the layout (never over the canvas, so a fit never hides nodes behind it) and collapses from its chevron or the toolbar toggle; the canvas takes the width and re-fits |

**Expansion.** One click on a relation adds 25 neighbours (`GET …/links?per_link=25&offset=0`); the menu row then reads
`25/1620` and the next click continues from `offset=25`. "All linked objects" takes up to 10 per relation in one go.
Neighbours already on the canvas are not duplicated — only the missing edges are added. Direction follows the ontology:
`direction === 'in'` means the neighbour points at the selected object.

**Where edges come from.** A link is only drawn when a walk found it: expanding a relation adds its 10/25 edges, the
shortest path adds the chain. A searched object — or a type's 20 instances — arrives as loose nodes, so adding a type
immediately posts those objects to `links-between` and draws the links among them (a `prevCycle` chain, a `HAS_PARENT`
tree). When the canvas holds more than one node and no edge, the status bar says so and names "Links to objects on
graph".

**Search Around panel (multi-step).** Every relation row in the menu has a funnel button opening the docked right-hand
panel (`SearchAroundPanel`), as Vertex's: Selected objects → per step `Relation` (a select over the relations of the
current type), `Filters` (`ObjectSetFilters` chips over that step's target type), `Resulting objects` with count →
`Add link` for the next hop (up to 4 steps, each removable) → **Add to canvas**.

One `POST /api/object-types/{id}/objects/{obj}/walk` call walks the whole chain as a single Cypher pattern
(`(n0)-[r1]->(n1)-[r2]->(n2)…`) with each step's `f=` filters in the WHERE on that step's node, so a filter on a
later step narrows the count of every earlier step — the panel's per-step counts are distinct counts over complete
chains. The response also carries the nodes and links of up to 25 complete chains, which is what **Add to canvas**
adds. The old single-hop `GET …/links` filter (`f=`, repeatable) stays for one-step use.

**Intersection objects.** Each step also has `Intersection objects`: restrict it to specific objects of its target
type — select them on the canvas and press "Use the N selected on the canvas", or keep the empty state (any object of
the type). It travels as `object_ids` on the step (`n{i}.<key> IN …` in the walk's WHERE; a disjunction of key
equalities for composite keys) and is saved with the Search Around. The panel keeps the object it was opened from
while the selection is free to change, which is what makes picking them possible.

The panel also opens from the right-edge **Search Around** tab of the canvas (enabled when one object is selected
and it has relations — the tab uses that object's first relation and the panel's Relation select changes it).

**Saved Search Arounds.** The panel header carries a picker of saved Search Arounds for the current start type and
`Save…` — the chain of steps is stored as a resource (`/api/search-arounds`: name + start type + steps, owner, no
objects), and loading one puts its steps back into the panel to run from the selected object. A saved one can be
deleted by its owner.

**Selection of several objects.** The same menu works on the whole selection: "All linked objects" expands every
selected object (10 per relation each). With exactly two selected, **Shortest path** asks
`GET …/objects/{id}/path` and adds the chain — its nodes and directed links — selecting the whole path, or toasts
"not connected within 4 hops". **Links to objects on graph** posts the canvas's objects to
`POST /api/object-types/links-between` and adds edges the walk never revealed (two objects already on the canvas
linked to each other), toasting how many were added.

**State** is a snapshot `{ nodes, edges }` (`objectGraphModel.ts`, keys `typeId:objectId` and
`linkTypeId|source|target`). Every change pushes the previous snapshot onto an undo stack (last 50); URLs do not yet
carry the graph.

**Backend read** (`GET /api/object-types/{id}/objects/{obj}/links`) carries `count` (the total for the group, not this
page) and accepts `offset` — the menu's number and "expand more" read these.

## Design-system scope

The suite has three sections under its own rail (`ExplorerNavRail`): **objects**, **links**, **explore**. The
first two are lists and a detail each; **explore is a workspace**, and the split is deliberate:

| Page | Shell | Shared parts it uses |
|---|---|---|
| objects / links | `ListPage` (title + subtitle + body) | `ListPage`, `Loading`, `EmptyState`; the card grid is this page's own |
| objects/:typeId, links/:typeId | the page's own header and toolbar | `ds-table`, `Dialog`, `SearchField`, `TableRowActions` |
| explore | **no list shell** — a full-height workspace | `Pagination`, `ds-table`, `Loading`, `EmptyState`, `ds-control` |

Explore is not wrapped in `ListPage` / `EntityViewShell` for a structural reason, not an oversight: `.ds-page`
carries the app gutter and a page scroll, while the workspace must give the canvas the remaining height and own
its own scrolling. The rail already supplies navigation, so an entity shell would be a rail inside a rail.

**Canvas colours are read from tokens, never written as literals.** A canvas cannot resolve `var(--…)` — an
unparseable colour string falls back to black — so the workspace reads `--color-bg-surface`,
`--color-bg-elevated` and `--color-text` from the document element and re-reads them when `data-theme` changes.
Hardcoding them (as this page once did, `#f8fafc` and `rgba(255,255,255,0.95)`) produces a light canvas in dark
mode, which is the same mistake as a black one.

## Surfaces

| Surface | Description |
|---------|-------------|
| Query | **Cypher** tab (manual) or **Natural language** tab (generate + run); checkbox selection seeds `buildCypher` (chained links or `UNION` branches) |
| List view | Paginated table (25–200 rows per page, client-side) to limit DOM size on large `RETURN` sets |
| Graph view | `react-force-graph-2d` canvas; fills remaining main-column height (`app-content--object-explorer` flex layout) |
| Style panel | Collapsed-by-default legend on the right: per object-type node stroke color, per link-type edge color |
| Controls | Layout mode select, reheat simulation, center view, zoom in/out/fit, fullscreen overlay |
| Result header | Row count; says "first N rows only" when the server truncated at 500 |

## Graph data pipeline

`frontend/src/pages/object-explorer/exploreCypher.ts` holds the two pure functions: `buildCypher` (selection → query)
and `resultToGraph` (rows → nodes and links).

1. **The API returns the graph, not just property bags.** POST `/api/ontology/explore` returns
   `{ columns, rows, truncated }`. A node is `{ _id, _labels, ...props }`, a relationship is
   `{ _id, _type, _start, _end, ...props }`, a path is `{ _nodes, _relationships }` — element ids, labels and
   relationship types all come from Neo4j (`_serialize_val` in `backend/app/api/ontology_explore.py`).
2. **Nodes** are keyed by `_id` (element id), so an object that appears in ten rows is one node. `objectTypeId`
   comes from matching `_labels[0]` against the object type's `neo4j_label`; the on-screen name uses the type's
   `display_property`, then `name`, then a key property, then any scalar.
3. **Links** come from the returned relationships: `_start` → `_end`, `linkTypeId` from matching `_type` against
   the link type's `neo4j_rel_type`, and the edge is labelled with the link type's name (or the raw type when no
   link type matches). Nothing is inferred from column order — `RETURN b, a` draws the same edge as `RETURN a, b`.
4. A relationship returned without its endpoints (`RETURN r` alone) still draws its edge: the endpoints are added as
   placeholder nodes.
5. **`buildCypher` uses the stored identities** — `neo4j_label` / `neo4j_rel_type`, never the display name
   (`AllocationLine` is indexed as `allocationLine`, `毛利产品` as `MarginProduct`; a name-derived label matched
   nothing). Link types that meet at a type chain into one path
   `(a)-[r0]->(b)-[r1]->(c)`; link types with no shared type become `UNION` branches (each `RETURN a, r, b`), never
   a comma-separated Cartesian product where a `LIMIT` returns unrelated pairs. Several object types are `UNION`ed
   the same way.
6. **Truncation is reported.** The server returns at most 500 rows (`MAX_CYPHER_ROWS`) and sets `truncated` when
   more records existed; the results header shows the row count, and when truncated says the rows are the first N
   only. The generated queries ask for `LIMIT 100` per branch; the query text is editable, so a reader can raise it.

## Layout modes

`ForceGraph2D` is configured in `ObjectExplorer.tsx`. Default is **force-directed** (`dagLayoutMode === ''`, no `dagMode`).

| Mode | Mechanism | Best for |
|------|-----------|----------|
| **Default** (empty) | d3 force simulation: charge ≈ `-400`, link distance ≈ `80`; nodes are **not** pinned | General instance exploration; graphs with **cycles**; hub-and-spoke (many leaves → few categories) |
| **LR / RL / TD / BU / radial** | `dagMode` + dagre via `react-force-graph-2d`; charge ≈ `-500`, link distance ≈ `150`; `dagLevelDistance` 150 | **DAGs** only — trees or strict pipelines with no directed cycles |

On simulation end, **Default** calls `zoomToFit(400, 50)` so the graph uses the viewport once forces settle.

### DAG layout cycle warning

Hierarchical modes require a **directed acyclic graph**. When dagre detects a cycle, `onDagError` shows a toast (`toastDagWarning`): layout name + up to three node ids in the loop.

Cycles are common in real ontology data (e.g. self-referential link types like `Has_Parent`, `CascadesTo`) or from query paths that return `A → … → A`. The layout may still render something, but layering is unreliable — prefer **Default** for cyclic instance graphs.

Unlike the [ontology schema graph](ontology.md#ontology-overview-graph) on `/ontology`, Object Explorer does **not** omit self-referential link types; it shows whatever the Cypher result implies.

## Rendering choices that work

These details explain why **Default** tends to show readable links and label size without extra layout code.

### Keep force simulation authoritative

Node positions come from the simulation (`node.x`, `node.y`). Custom `nodeCanvasObject` draws a rounded rect **centered on those coordinates**, so edge endpoints align with box centers. Replacing Default with fixed grids, viewport normalization, or pinned `fx`/`fy` + `cooldownTicks={0}` broke the coordinate system relative to links and `zoomToFit` — edges collapsed or nodes stacked.

**Do not** replace Default force layout wholesale for instance graphs; at most tune forces or result size.

### Label size vs zoom

```ts
const fontSize = Math.max(10, 12 / globalScale);
```

`globalScale` is the canvas zoom factor: when zoomed out, labels grow in graph space so **screen size stays ~12px**. Capping font size without matching spacing caused overlap; removing the inverse scale made labels illegible when zoomed out.

### Edge visibility

- `linkCurvature={0.15}` — slight curve separates parallel edges.
- `linkDirectionalArrowLength={6}` — direction hint on instance edges.
- Per-link stroke from link-type color picker (default gray).

### Reheat

The refresh control calls `d3ReheatSimulation()` to re-run forces after manual pan/zoom or when the graph feels stuck in a local minimum.

## What we tried and reverted (instance graph)

Experiments on Object Explorer Graph view (not the ontology **schema** graph) showed:

| Approach | Problem |
|----------|---------|
| Custom layered / grid layout + pinned positions | Dense bands, radial single-node layers at one angle, links detached from boxes |
| Large `spacingScale` + `zoomToFit` | Huge graph coordinates compressed into unreadable lines |
| Replacing `resultToGraph` without preserving force + fit | Incorrect edges plus broken layout |
| Hierarchical layout as default | Cycle warnings; poor fit for hub-and-spoke query results |

**Takeaway:** Instance graphs are **query-result-shaped** and often cyclic; force simulation + auto fit matches that better than schema-style DAG layout.

## Contrast with Ontology overview graph

| | Object Explorer (`/object-explorer`) | Ontology overview (`/ontology` Graph) |
|---|--------------------------------------|----------------------------------------|
| Data | Neo4j **instances** from user Cypher | **Schema**: object types + link types from API |
| Model | `exploreCypher.ts` (`resultToGraph` / `buildCypher`) | `ontologySchemaGraphModel.ts` + `OntologySchemaGraph.tsx` |
| Self-ref links | Shown when data/query includes them | Omitted from diagram |
| Default layout | Force simulation | Custom layered schema layout (`lr` internally) |
| Edges | Curved (`0.15`) | Straight (`linkCurvature=0`) |
| Click | — | Opens object/link type browse pages |

Reuse patterns (colors, layout select UI, zoom controls) but **not** the schema layout engine for instance exploration.

## Operational notes

- Generated checkbox Cypher uses `LIMIT 100` per branch; the server caps a response at 500 rows and flags
  truncation. Dense graphs are expected — narrow the query, add a `WHERE`, or use List view for the full row set.
- Graph view requires at least one node-shaped column (`_id` + `_labels`) in results; otherwise **no graph data**
  empty state.
- Model: `exploreCypher.ts` (`resultToGraph` / `buildCypher`), tested in `exploreCypher.test.ts`.
- Fullscreen graph uses `object-explorer-graph-fullscreen`; canvas size tracked with `ResizeObserver` on the graph container.
- i18n namespace: `objectExplorer` (`frontend/src/i18n/locales/*/objectExplorer.json`).

## Likely follow-ups (not implemented)

- Optional force tuning UI (charge / link distance) without changing layout mode.
- A suggested `LIMIT` when a generated query is truncated (the header states the truncation; it does not propose one).

## Getting back

Every exploration page carries a link back to the list (`← 对象浏览器`) above its title — the same `ListPage back` slot
the rest of the app uses. Both the link and the list's own heading name the **area** (对象浏览器 / Object Explorer, the
name in the navigation), not a task: "探索数据" as a page title read as an invitation while you were already exploring, and
as a back link it read as an instruction rather than a destination. A saved exploration's title is its own name, so its subtitle leads with the **type** it is built on:
without that, the page says "需求分布 · 2026-W46" and never which object type it is a view of.

There is no breadcrumb trail beyond that one level: the explorer has two levels (list → exploration), and the third level
(a single object) opens as a panel over the exploration rather than as a page, so there is nothing deeper to spell out.
The `Explorations ▾` menu stays for switching to another exploration without going back first.

## The object panel

Opening a row (or `?o=<typeId>:<objectId>`) reads that object in a panel over the exploration: its properties in the
type's declared order, the Actions applicable to it, recent Actions, and its links grouped by link type. Each group is
walkable — clicking a neighbour reads that object instead, and Back returns.

**Set by rules** above the properties lists what a rule wrote on the object (`derivedFacts` / `readableProps` in
`objectDerived.ts`, tested in `objectDerived.test.ts`): each derived property and its value, then the rule's name
(linked to `/ontology-rules/<id>`), the version, the time, and the ids the condition walked through — all read from the
`<property>__derived` evidence string the rule writes. Both that string and the derived value are kept out of the
property list below, so the evidence is never shown as raw JSON and the value appears once.

**Graph** in the links heading draws the same links as a star (`ObjectNeighborhoodGraph.tsx` + the pure
`neighborhoodLayout.ts`, tested in `neighborhoodLayout.test.ts`): the object in the middle, its neighbours on an
ellipse grouped by link type, one series colour per group, the legend naming direction, target type and count (`+`
when the API's `has_more` said there are more than it returned). At most 16 neighbours, 8 per link type. Clicking a
neighbour in the drawing walks the panel there, as the list does. A star is the honest shape: every neighbour is one
hop away, so there is no tension for a force simulation to resolve.

The same heading has a **Path…** button (`ObjectPathDialog.tsx`): search for another object (the ontology-wide object
search) and see the shortest chain of links between the two — `GET /api/object-types/{id}/objects/{obj_id}/path`,
walked undirected, at most 4 hops by default (1–6 allowed). The chain lists each object with its type and, between
them, the relationship name with an arrow saying which way it runs; clicking a node in the chain opens it in the
panel. "How are these two connected" is a walk, not a property — the same question a rule's `path` asks.

## Charts

A chart is one `c` parameter, settings trimmed to the ones that were chosen:

```
?c=product_type&c=premium_range&c=@Covered_Diseases/icd_code
?c=region~avg~lead_time_weeks          ← prop~metric~measure
?c=tier~~~~~~pie~2                     ← …~kind~span
```

One parameter per chart rather than one blob: `;` is a parameter separator to some proxies, and a fixed eight-slot row
made three plain charts read `product_type~~~~~~~;premium_range~~~~~~~;…`.

| Shape | `kind` / setting | What it answers |
|---|---|---|
| Value list (bars / pie / **table**) | `kind=bars` (default), `pie`, `table` | "how are they spread" — the table sorts its columns and, when the list is complete, adds a summary row |
| Histogram | a numeric property (intervals are decided from the data) | "where is the bulk" |
| Timeline | a period property (`time_format`) | "getting better or worse" |
| Cross-tab | `split=<property>` | two dimensions at once |
| Single value | `kind=stat` + any metric including `unique` | one number for the whole set |
| Identifier | every value holds one object | says so instead of drawing twenty bars of height one |

`metric` is `count | sum | avg | min | max | p50 | p90 | linked | unique`. `unique` counts the property's distinct values
and is a fact about the set, so it is offered only on the single-value chart. Comparison (a second set) is limited to
`count | sum | avg`: a percentile or an extreme of two sets cannot be combined into one number, and `unique`/`linked`
count things that exist inside one set only. Rather than answering such a request with a 400, the compare control is
disabled while a chart asks for one of them, and with a baseline in play those metrics are not offered.

A value list's sort is the reader's: `order=count-desc` (default), `count-asc` (the long tail first), `value-asc`,
`value-desc`. A period chart keeps its own order — a trend is not a ranking — and a chart with a metric ranks by that
measure, because "which industry earned most" is the question that made it. In the address the sort travels as one
token in its slot (`ca`, `va`, `vd`; the default is not written, and `v` from an older layout means `value-asc`).

A chart can also be read **inside itself**: `value_q` narrows the charted property's values ("only tiers containing
silver"). It applies to the groups, not to the objects, so the counts stay the counts of the values that remain — and
it is committed once the typing pauses, not once per keystroke.

A condition is built, not typed: choose the property (searchable, sorted by the label readers see, including
`@link/prop` for a neighbour), choose the comparison, then choose from **the values the property actually holds in this
set** — with their counts, filterable by a keyword that narrows the values (`value_q`) rather than the set. Picking
several values writes one `in` (`tier in B,C`) instead of several `eq` chips, which would be an impossible AND; picking
one writes `is`. A numeric property answers with intervals instead of a list, so the value is typed there.

`is empty` and `has a value` are conditions on their own and are written without a value (`tier:is_null`), not with a
trailing colon.

A **link** is a condition too, and it is asked as a fact about the object rather than a comparison on the neighbour:
the property list offers the linked type itself (`AllocationLine`), whose only two comparisons are has one / has none,
written `@lineOfDistributor:is_not_null` / `:is_null`. It compiles to `EXISTS { MATCH (n)<-[:REL]-(m) }` (or its
negation), so it narrows charts the way any other condition does. Measured on `Distributor`: 180 have lines, 0 do not;
a link the type does not have is a 400 naming it.

### Actions on a set

The header's **Actions** lists the action types of this object type, each with the submission criteria it declares (or
its description). What the menu offers depends on what is ticked:

| Ticked | Offered |
|---|---|
| one object | every action that applies to it: per-object runs, `exclusive` ones (pick one of a set), inline edits |
| several objects | the per-object ones that apply to all of them; the count of ineligible objects is the reason shown |
| none | actions that **create one object** from their own form (under a *New* heading), and actions whose author allowed **running over the whole set** (`batch`) — acting on 180 objects because nothing was ticked is not a mistake you can undo |

A create is never offered while rows are ticked: "Actions (1 selected)" beside it would promise to create one per
row, and it creates one. It appears only with nothing ticked, where "new" is the whole question.

An action that cannot run now is listed *disabled with its reason* rather than hidden: a vanished capability is one nobody
discovers. Parameters that name a selected object are prefilled from the ticked rows; when several objects are ticked and
the parameter takes one, nothing is prefilled — the reader says which.

One run covers at most **200 objects** (the executor writes one audit row per object, sequentially). The menu says so
before the form opens, with the set's size and the limit, instead of answering 400 after the parameters are filled in.

### Comparing two sets

`vs` names the baseline. Three shapes: `all` (every set's widest question, "is this group unusual?"), a saved
exploration's id ("is this scenario better than last week's?"), or **a set written on the spot** —
`c:` followed by the conditions, each URL-encoded and joined by `;` (`vs=c:above_max%3Aeq%3Afalse`). The third is the
documentation's "create a new set of objects for comparison": the Compare menu's last item opens the same condition
builder the current set uses, and what it writes never touches the address's `f` — a baseline is not a filter on the set
you are looking at. The **Compare** control sits in the controls row under the search box, so it is
reachable from both perspectives — the Results view shows the baseline's rows, and a comparison you cannot turn off from
there is a trap. The `vs` in the address is the state; the picker writes it. Every chart is asked twice and drawn as a pair, with the delta; the Results
table shows the baseline's rows beside the current set's.

What crosses over and what does not:

| | crosses to the baseline | why |
|---|---|---|
| the keyword (`q`) | yes | it is the same question asked of both sets |
| the conditions (`f`) | **no** | a condition is how a set is defined, and two compared sets exist *because* their conditions differ — carrying `cycle eq W47` onto a set already filtered to W46 would empty it |
| charts | no | they are about the current set's properties |

The baseline travels with the view: `layout.compare` stores it, opening a saved exploration restores it, and changing it
counts as an unsaved change. Sharing a comparison does not widen access to either set's objects.

Clicking a value filters — **keeps** it or **excludes** it, chosen once in the charts header — and holding ⌘/ctrl adds the
value to the same property's `in` condition rather than a second `eq` chip (two of those would be an impossible AND).

A chart's settings open in its card and stay open while they change: the open panel is keyed by the card, not by the
chart's identity, which move together with every setting.

## Following a link

An exploration is about one type. **沿关系跳到 / Follow link** changes the subject to a type on the other side of a link,
keeping the conditions by moving them one hop out: `tier in B,C` on Distributor becomes `@lineOfDistributor/tier in B,C`
on AllocationLine (measured: 152 of 180 distributors → 10,944 of 12,960 lines). The word the reader typed travels too —
the question stays, the subject changes.

Two deliberate limits. The control is disabled when a condition already crosses a link (`@plan/cycle eq W46`): moving it
out again is *two* hops, and refusing beats silently widening the set to "any cycle". And the charts do not travel: they
are about the previous type's properties, so the target opens with its own.

The word is **not** "pivot": a pivot table is the cross-tab this page already draws (`split`), and one word for two
different things in the same product is how a reader learns to distrust both.

## Saving an exploration

An exploration is a view of **one type's** objects, so there is no empty "new exploration" form: a reader picks a type
(the home page's card, a group, or the object search), adjusts what they are looking at, and presses **保存探索** in the
header. On 我的探索 the same route starts from the section's 从对象类型新建 link, which returns to the type list.

The dialog asks for a name and for who may open it (private, or shared with anyone who can already read the data —
sharing never widens access to the objects). On a saved exploration the same button reads **更新探索** and offers a second
write, **另存为新探索**: the current state as a new row while the original stays as it was. A copy that keeps the name
gets a suffix, because two identical rows in a list are indistinguishable. Deleting stays on the card in 我的探索, and the card states what the row holds — `4 张图 · 7 列 · 1 个条件 · 更新于 …` —
because two explorations over the same type are otherwise the same two lines of text.

What is stored is the **state**, not just the name: the keyword, the conditions, the sort, the charts and the columns.
The layout a *type* opens with (charts, columns, widths, perspective) is a different thing and has its own menu.

## Undo

There is no undo button. Every reader edit (a condition, a chart, a column, a sort, the comparison set) is a push onto the
browser's history, so **the browser's Back *is* undo** and restores exactly the previous state — the state is the
address. The page used to carry its own pair of buttons that called `history.back()` / `history.forward()`; they were
removed because their enabled state could not tell "an edit of this exploration" from "the previous page of the tab", and
after a new edit the redo button stayed enabled while doing nothing. Two controls that lie are worse than the browser's
own, which at least only does what it says.

## Addresses

One subject per address:

| What | Address |
|---|---|
| A type's objects | `/object-explorer/explorations/<typeId>` |
| A saved exploration | `/object-explorer/explorations/saved/<id>` |
| The explorer's home (types, my explorations, object search) | `/object-explorer/explorations` |

### The link is the API

Everything the page shows is in its query string, so an external system builds a link by writing the parameters it wants
and the page obeys — no serialisation step, no "generate URL" endpoint. The header's copy-link button hands over the
current one.

| Parameter | Means |
|---|---|
| `q` | the keyword search (the documented syntax, `AND`/`OR`/`NOT`/`"phrase"`/`( )`/`term*`) |
| `f` | one condition, repeatable: `<prop>:<op>:<value>`, `@link/<prop>:<op>:<value>`, or `@link:is_null` |
| `c` | one chart, repeatable: `prop~metric~measure~split~buckets~order~kind~span~valueQuery`, trailing unset fields dropped |
| `cols` | the Results table's columns, comma-separated; present-but-empty means "none" |
| `sort`, `ps`, `p` | the table's sort, the preview rail's sort, and `explore` / `results` |
| `o` | the object panel: `<typeId>:<objectId>` |
| `vs` | the baseline the charts are compared against (a saved exploration's id or `all`); stored in the layout too |

A link that opens a **saved** exploration is `…/saved/<id>`; its own stored layout is the starting point, and a `c`/`cols`
already in the link wins over it (a shared link, or a chart added after arriving).

A saved exploration used to be `?saved=<id>` on the type address — one address naming two subjects. The two ids could
disagree (another type's layout applied to this one's rows), and a tool that strips the query string silently changed the
subject from "my saved view" to "this type's default view". `?saved=` links still work: the page redirects them to the
saved address, whose row is the authority on which type it belongs to (`savedRowTypeId`).

## Search

Two boxes, two questions, one syntax (`docs/research`-free summary of the rules in `search_query.py`):

- **Inside an exploration** (`?q=`): one type, **one hop included** — a line whose only text is a uuid is still findable
  by its distributor's name (`深圳` → the 576 lines whose distributor sits in 深圳).
- **On the explorer's home** (`POST /api/object-types/search`): across types, **own fields only**. A match through a
  neighbour would put an object in the results whose own text has nothing to do with the query.

Syntax (`search_query.py`) is a real grammar — lexer → AST → Cypher — not a token loop:

| Written | Means |
|---|---|
| `a b` | `a OR b` — juxtaposition is OR (the documented default, unlike most query languages) |
| `a AND b`, `a OR b` | as written; `AND` binds tighter than `OR` (`a AND b OR c` = `(a AND b) OR c`) |
| `(a OR b) AND c` | parentheses decide the grouping (ASCII or Chinese IME `（）`) |
| `"yellow cab"` | one phrase (also `“…”`) |
| `NOT x` | an exclusion from **the whole query** |
| `term*` | starts with — `东*` finds 东南亚 but not 华东; a star inside quotes is literal (`"a*b"`) |

`NOT` is a filter, not a disjunct: `突破 OR 规划 NOT CPI` means `(突破 OR 规划) AND NOT CPI`, which is what Lucene gives
`a OR b -c`. Both other readings were observed and both are wrong: as a third OR branch, `NOT CPI` matched every object
that does not mention CPI (114 of 115 — adding an exclusion *increased* the result set); as a constraint on the last
clause only, a `突破` row that mentions CPI survived. The price of that rule: a negation cannot be confined to one branch
(`(A AND NOT B) OR C` excludes B from everything). `NOT x` alone is a legitimate query — everything without x.

One implementation, three callers — the set's rows, a chart's aggregation (including its comparison set), and the home
page's cross-type object search. They differ in **scope**, not grammar: inside an exploration a term also matches one hop
away; on the home page it does not (a match through a neighbour would name an object whose own text has nothing to do
with the query). The home page's **cards** (types, saved explorations) are a second, simpler matcher — any *word* of the
query (`queryTerms`) — because they filter in the browser as you type and the full grammar is the server's job.

A query that is not a query is a **400** with the position: `unclosed '(' (at character 1)`, `AND at the end of the
query`, `empty parentheses`, `unclosed quote`, `NOT must be followed by a term`.

`term*` is the documented "Starts with" modifier, and it is about the value rather than the side of a link: a prefix
term still reaches one hop away. Measured on `Distributor` (180 objects): `华东` 36, `华东*` 36 (already a prefix),
`华*` 120, `东*` **9** — every one of them 东南亚, where the unstarred `东` also matches 华东 and 山东.

Both look at the same fields: `search_properties` (declared by the type) + `display_property` + the key. Declaring is
how a type says what is worth searching — scanning every property made `area = 深圳` answer for 5,597 stocks.
