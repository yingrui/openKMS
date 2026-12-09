# Domain services

Domain services are the enterprise operations that an ontology Function or Action can call. The
**Domain services** app is a bounded-context workbench: the home page shows business boundaries
(cards or a Context Map); each context holds its ubiquitous language (carefully chosen domain
objects), the operations it exposes, and strategic relationships with other contexts. The URL,
credential, transport, timeout, and allowed paths are deployment details on each service, not on
the home page.

## Product boundary

The model covers the strategic DDD layer for a microservice landscape:

```
bounded context → domain objects ⇄ associations → domain service → deployment
bounded context ← Context Map edge → bounded context
```

Domain objects are **not** Object Types. They are few, hand-picked nouns in the context’s language
(typically aggregate-level). An optional **`is_root`** role marks the aggregate entry for that
boundary — not Entity / Value Object / Aggregate as peer kinds. Value objects, DTOs, table fields,
and Ontology Manager types stay out. Realization as an Object Type is a later concern with its own
readers — not an optional FK on the domain object.

**Associations** are model edges **inside** one context (how those nouns relate). They are distinct
from strategic Context Map relations between contexts. When both ends of a Link type already appear
as domain objects in the same context, the association can be seeded from that Link type; authors
may add more carefully. Semantic-model joins stay in Catalog — they are not copied here.

It does not model repositories, factories, or domain events. A Domain Service (product sense) is
not a synonym for an ontology Function or for a DDD domain service: a Function is openKMS-authored
logic; a Domain Service here is an enterprise operation exposed for governed calls.

**Context Map:** strategic view in the Vernon / Brandolini / [Context Mapper](https://contextmapper.org/docs/examples/)
sense — an oval per bounded context (name + optional object count), clustered by collaboration
and draggable. Edge ends carry CML-style roles (`U`/`D`, or `U,S`/`D,C` for customer–supplier —
roles alone imply the pattern). Symmetric patterns (`Partnership`, `Shared Kernel`) sit on the
mid-edge.
Domain objects are **not** listed on the strategic map. Each context’s **Overview** shows a
read-only domain-model diagram (boxes = objects, arrows = associations, Root = tinted aggregate entry);
edges are laid out by a deterministic force pass (a two-band layering crossed almost every edge on the
common three-roots-to-five-dependents shape) and labels are placed beside their line, clear of boxes;
edit on the Domain objects tab. Runtime `client.external` resolve and call do **not** read
relations, domain objects, or associations. Upstream/downstream *patterns* (OHS, PL, ACL,
Conformist) are not modeled yet.

Ontology **groups** remain a Manager browsing aid. They are not merged with bounded contexts.

## Information architecture

| Route | Subject |
|---|---|
| `/domain-services` | Bounded contexts (cards) or classic Context Map |
| `/domain-services/contexts/:id` | Overview: domain-model diagram (objects + associations + Root) |
| `…/objects` | Domain objects and their associations in this context’s language |
| `…/services` | Domain services in this context |
| `…/relations` | Strategic Context Map edges touching this context |
| `…/consumers` | Functions and Actions that call those services |
| `…/settings` | Settings: name and vision |

## Context Map relations

Edges live in `domain_context_relations`. Kinds align with Context Mapper / DDD:

| Kind | Role of `from` / `to` |
|---|---|
| `partnership` | Symmetric (stored with `from_id < to_id`) |
| `shared_kernel` | Symmetric (same normalization) |
| `upstream_downstream` | `from` = upstream, `to` = downstream |
| `customer_supplier` | Same direction as upstream–downstream (a specialized form) |

## Runtime contract

```python
client.external("pricing").post("/api/quotes", payload)
```

The name resolves to a Domain Service. Secrets are encrypted and never returned by list responses.

## Bounded contexts

A bounded context has a display name, stable API name, vision (`description`), and domain objects
in `domain_context_objects`. Every Domain Service belongs to one context. An empty `未归类`
context is not shown on the home page.

## Neighbouring apps

| Question | App |
|---|---|
| Which business boundaries exist, how they collaborate, and what operations they expose? | Domain services |
| How are types, links, groups, and Action rules governed? | Ontology Manager |
| Instances, conditions, charts for a type | Object Explorer |
| Tables, joins, metrics, quality | Catalog |
| Authoring call logic by service name | Function Editor (links back here) |

## API

`/api/ontology/domain-services`:

- `GET/POST /contexts`
- `GET/PATCH /contexts/{id}`
- `POST/PATCH/DELETE /contexts/{id}/objects[/{object_id}]`
- `GET /contexts/{id}/relations`
- `GET/POST /relations` · `PATCH/DELETE /relations/{id}`
- `GET/POST /` · `PATCH/DELETE /{id}`
- `GET /k8s-clusters`
- runtime-only `POST /by-api-name/{api_name}/resolve` and `/call`
