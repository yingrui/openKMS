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
bounded context → domain objects (aggregate-level nouns) → domain service → deployment
bounded context ← Context Map edge → bounded context
```

Domain objects are **not** Object Types. They are few, hand-picked nouns in the context’s language
(typically aggregate roots). Value objects, DTOs, table fields, and Ontology Manager types stay
out. Realization as an Object Type is a later concern with its own readers — not an optional FK on
the domain object.

It does not model repositories, factories, or domain events. A Domain Service (product sense) is
not a synonym for an ontology Function or for a DDD domain service: a Function is openKMS-authored
logic; a Domain Service here is an enterprise operation exposed for governed calls.

**Context Map:** dashed regions are contexts filled with domain objects; thicker lines bridge the
same domain-object name across contexts; labeled arrows are strategic relations
(`partnership` / `shared_kernel` / `upstream_downstream` / `customer_supplier`), authored on the
Relations tab. Runtime `client.external` resolve and call do **not** read relations or domain
objects.

Ontology **groups** remain a Manager browsing aid. They are not merged with bounded contexts.

## Information architecture

| Route | Subject |
|---|---|
| `/domain-services` | Bounded contexts (cards) or classic Context Map |
| `/domain-services/contexts/:id` | Overview (vision) |
| `…/objects` | Domain objects in this context’s language |
| `…/services` | Domain services in this context |
| `…/relations` | Strategic Context Map edges touching this context |
| `…/consumers` | Functions and Actions that call those services |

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
