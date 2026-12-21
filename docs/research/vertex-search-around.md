# Palantir Vertex — Search Around (research)

Research note on **Vertex**, Palantir Foundry's graph-exploration app, focused on **Search Around** — the interaction
that adds related objects to a graph. Sources: the Foundry docs under `foundry/vertex/*`, fetched 2026-12-21
(12 pages, full markdown). Every claim below comes from those pages; section names are cited. Nothing here is
implemented — this is the design input for a reworked Object Explorer graph surface.

**Related:** [Palantir Object Explorer vs openKMS](palantir_object_explorer_vs_openkms.md) ·
[Ontology Rules](../features/ontology-rules.md) · [Object Explorer](../features/object-explorer.md)

---

## 1. One-sentence verdict

**Search Around is not a query builder — it is "select objects, see what is adjacent, add it".** The graph is built
one click at a time from what is selected on the canvas; a multi-step panel, repeat/skip loops, filters and parameters
extend the same idea when one hop is not enough. Cypher does not appear anywhere in Vertex.

---

## 2. What Vertex is

Vertex is Foundry's **operational graph** application (`overview`): "visualize and quantify cause and effect across the
digital twin of your real-world organization", with curated **system graphs** plus ad-hoc graphs, simulation,
time-series and events. That is broader than openKMS needs. The part worth studying is the exploration core:
`explore-object-relationships` and `saved-search-around-v2`.

A new exploration starts **blank**, from the workspace: "+ add objects" → an object search pop-up → the chosen objects
become the first nodes (`explore-object-relationships` › Start a new exploration). Selecting a node opens a
**selection panel** of its properties; derived properties (functions) show at the top.

---

## 3. The Search Around menu (one hop)

Right-click on **one node or a group of selected nodes** (`explore-object-relationships` › Explore related objects):

> "Select from the list of related objects to add them to the graph. **The total number of objects of each type is
> shown within the dropdown list.** With many objects, consider selecting **Open** next to the number of objects to
> include additional filters."

Three built-in entries beside the per-relation rows:

| Entry | What it does | Notes |
|---|---|---|
| **All linked objects** | adds every linked object immediately | also the "Add all linked objects" button; `Cmd+Shift+S` / `Ctrl+Shift+S` |
| **Shortest path** | shortest path from the first selected object to the second, stops at the first result | **only when exactly two objects are selected** |
| **Links to objects on graph** | finds links between the selected objects and objects *already on the graph* | `Cmd+Option+S` / `Ctrl+Alt+S` |

The per-type rows carry a count, and the count is the affordance: you decide whether to add 3 or 1,200.

**Object-backed link types** (`explore-object-relationships` callout): the menu lists the object type on the *far
side* of the link and hides the backing object; after the Search Around the backing object is shown as the edge, and
selecting the edge shows its properties.

### Selection operations are not Search Around

Keyboard on what is already on the graph (`explore-object-relationships` › Navigate the current graph selection):

- `L` — select linked objects
- `Shift+L` — expand the current selection to linked objects
- selection menu — select linked objects by type or follow a particular link

> "These operations change the selection. **Use a Search Around when you want to retrieve additional objects from the
> Ontology.**"

That split matters: **selection** works on the loaded subgraph (free, instant); **Search Around** is the only thing that
queries the ontology for new objects.

---

## 4. Three kinds of Search Around

(`explore-object-relationships` › Types of Search Around)

| Kind | Source of the traversal | Reusable? |
|---|---|---|
| **Ontology Search Arounds** ("relations") | the ontology's link types — defined in Ontology Manager, appear automatically | yes — no setup |
| **Search Around functions** | a Foundry Function that takes objects and returns `IGraphSearchAroundResultV1` (`generate-graph-functions`, `derive-property-functions`) | yes — as a function |
| **Saved Search Arounds** | built step by step in the Search Around panel | yes — saved as a resource |

The Typescript return shape for a function-backed Search Around is `IGraphSearchAroundResultV1`
(`directEdges`, `intermediateEdges`, `orphanObjectRids`, `objectRidsToGroup`, `layout`) — designed so the function can
decide the layout and group nodes. A Search Around function must take exactly one object/object-list argument; other
arguments become a generated parameter form.

---

## 5. Saved Search Around (V2) — the multi-step model

(`saved-search-around-v2`)

**Two phases, explicitly shown to the user.**

1. **Path planning** — turns the definition into a list of concrete **query paths** (one per route through the
   ontology). The user selects **Stage Query** to inspect them before running ("5 of 5 query paths", hover shows each
   step's link, filters, intersection objects). Planning can fail or warn *before anything runs* (depth / path count
   limits).
2. **Path execution** — each query path runs in three stages:
   1. **Search forward** — follow connections one step at a time from the origin, recording every explored connection.
   2. **Prune backward** — remove explored objects that do not lead to a valid result.
   3. **Connect links** — return only the links along surviving paths and add them to the graph.

   "Pruning is why a filter on a later step can narrow the results of earlier steps." Results are added **as each path
   finishes**; execution can be paused, resumed, restarted; **Pause execution on result** is an option.

**The definition** is a vertical list of blocks from a **Start block** to an **End block**:

| Piece | Behaviour |
|---|---|
| **Start block** | the current graph selection; shows each selected object type and a count; can hold several types; **Lock starting objects** keeps them while the selection changes |
| **End block** | the last step; gets a new step when one is added below it |
| **Step** | constrained by **Object Types**, **Link Types + direction (Forward/Reverse)**, or both; **Any Object Type** is a wildcard |
| **Filter** | per object type in a step; also **on the properties of an object-backed link type** |
| **Intersection objects** | restrict an object-type step to a predefined set of objects ("find paths from A that pass through B") |
| **Step loop** | repeats one step up to N times (needs Any Object Type or a self-linked type) |
| **Section loop** | repeats a group of steps (e.g. Airport → Flight → Airport → Flight) |
| **Skip loop** | alternate path that jumps from one block to a later one — drawn as an arrow |
| **Parameters** | String / Number / Boolean / Date / Timestamp; used in any filter field; runtime values from a graph or a Workshop variable |

Save/load: a saved Search Around is a **resource**; the save dialog also declares its **starting object types**, and from
then on it appears in the Search Around menu for objects of those types across all graphs. Marketplace packaging is
possible (except with intersection objects).

**V1 → V2**: V2 adds multiple object types per step, the Any wildcard, several link types per step with direction,
filters on object-backed links, step/section loops and skip loops. Migration caveat: V1 silently swapped reversed
range-filter bounds; V2 does not, so a reversed range returns nothing.

### Limits (`saved-search-around-v2` › Limits)

Planning limits are on the *shape*, not the data: 100 steps, 100 loops, 50 hops depth, 10,000 object types explored,
500 query paths per starting object type. Execution limits per step: 50,000 objects returned, 50,000 objects whose
links are loaded, 1,000,000 links loaded. **Most limits do not fail the query — they return partial results with a
warning.** A loop set to "unlimited" is bounded by the depth / path limits.

---

## 6. Making the picture readable

(`graphs-display-options`, `graphs-explore`)

- **Layouts**: Auto (force), Circular, Hierarchy (LR/TB, reverse, root node), Grid (staggered, dimensions),
  Horizontal Row / Vertical Column (order by property), Radial (center node, density), Cluster (by type or a
  low-cardinality property), Cartesian (x/y properties).
- **Grouping**: group selected nodes into one node (and ungroup a subset); group by a property value via the
  histogram; **group nodes into edge** — transactional objects ("a flight moves between two airports") become an edge,
  configured in the Ontology Manager as **link merging** (`link-merging`, and the "link via" option in the Search
  Around menu).
- **Node styling**: fill colour by property/time series/derived-property function, **subtitle**, **extended labels**
  (readouts), **badges** (count of linked events), node style (default node vs full object card).
- **Edge styling**: colour by a common property of the related objects, line type (straight/curved/orthogonal),
  **labels**, **line width by a property** ("movement and volume"), badges.
- **Edge direction is an ontology-level decision**: type classes `link_primary_direction`, `link_undirectional`,
  `link_bidirectional` (kind `vertex`), or hidden/reversed per graph.
- **Selection**: `L` / `Shift+L`, histogram filters (select ranges in a property, Filter to / Filter out; the active
  filters are chips over the canvas).
- **Saved styles** and **saved selections** (a named, coloured subset that borders its objects on the graph).

---

## 7. Saving and reuse

- A graph saves to a Foundry project; **Share** link; **Duplicate**; **Enable versioning** with Graph History and
  Revert (`save-share`).
- **Graph templates** (`graphs-template`): save an analysis as a template with **parameters** (object inputs +
  non-object inputs), **Search Arounds associated with each object parameter**, **layers/styling**, and **layout**.
  Preloadable by URL: `objectRid=…`, `objectSetRid=…`. Can be embedded in Workshop or an Object View.

---

## 8. What this means for openKMS

### What we already have

| Vertex | openKMS today |
|---|---|
| selection panel (object properties) | Object panel (`ObjectViewPanel`): properties, derived values + rule evidence, actions, links list |
| Search Around menu, one hop (counts per type) | `GET /api/object-types/{id}/objects/{obj}/links` (`per_link`, `has_more`, direction, target type) — the object panel's link list and the neighbourhood star |
| Shortest path (2 selected) | `GET …/objects/{obj}/path?to_type=&to_object=` + 「路径…」 dialog (built 2026-12-21) |
| Ontology Search Arounds | the ontology's link types (`link_types`) |
| Saved Search Around (multi-step, loops) | **nothing** — the rules app has `path` / `traverse` *conditions* over the same link types |
| A graph canvas to build on | the Cypher console `/object-explorer/explore` (a query + result graph, no state, no incremental add) |
| Saved graph / template | the Cypher console's URL params (`types`, `links`, `view`) — not an object graph |
| Object set → adjacency → add | — |

### What Vertex teaches, concretely

1. **The unit of interaction is a selection of nodes, not a query.** "What is adjacent to this (these) object(s)" is
   answered by the *menu*, with counts, before anything is fetched. Our panel answers it after opening one object and
   only one hop deep; the console answers it only if you can write the query.
2. **Two different operations**: changing the *selection* inside the loaded graph (cheap, local) vs **Search Around**
   (queries the ontology). Vertex names this split explicitly.
3. **Counts are the affordance.** "12 Runway" in the menu is why the user chooses Search Around vs Open (multi-step).
   Our `/links` returns ≤ `per_link` objects and `has_more` — not a number.
4. **Path planning is visible before execution.** The multi-step panel shows the concrete query paths before running
   and warns about limits. This is the same "compile-before-save" instinct as `compile_condition` in the rules app.
5. **The graph is built incrementally and survives** (it is a saved resource with a URL); ours is a one-shot result
   view that resets.
6. **Adjacency is not a graph query.** The default menu item is "All linked objects" (a one-hop expand) — a single
   Cypher query we could issue from the selection; no query language is exposed.
7. **Partial results are normal**: limits are warnings on a partial answer, never a failure.

### What not to copy

Time series, events, scenarios/simulation, media layers, Workshop embedding, Marketplace packaging, and
`IGraphSearchAroundResultV1`-style function extensibility are Vertex's operational-twin features. None of them is
needed to answer "what is connected to this object and how".

### Open design questions (to settle before implementing)

1. **Where does the reusable graph live?** Vertex saves the graph (query + layout + styling). openKMS has *objects
   sets* (explorations) saved as layout-on-a-type; a graph would be a new resource, or a perspective of an object
   set?
2. **One-hop from selection, or from one object?** Vertex flows selection-first; our object panel flows one-object-first.
   A canvas that shows a selection of *nodes* (from an exploration's rows, or chosen on the graph) is the Vertex flow.
3. **Do we need multi-step Search Around at all?** Its two main uses are (a) traverse N hops with a filter per step,
   (b) "find paths between A and B through C". Our rules `path`/`traverse` conditions already express (a) for
   *judgement*; for *exploration* the cheapest equivalent is page-by-page "search around" on the current selection.
4. **Counts before you expand**: adding a total count to the links read (a `count` per group) is cheap in Neo4j and
   unlocks the Vertex menu.
5. **Edge direction** is an ontology-level declaration in Vertex (type classes). openKMS has link types with a
   source → target and `is_transitive`; no display-direction setting (probably not needed for now).
