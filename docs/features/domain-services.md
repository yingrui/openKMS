# Domain services

Domain services are the enterprise operations that an ontology Function or Action can call. They
give an architect or FDE a business name and bounded-context home for an integration; the URL,
credential, transport, timeout, and allowed paths are the deployment details underneath it.

## Product boundary

The model deliberately stops at the strategic DDD layer:

```
bounded context → domain service → deployment
```

It does not model aggregates, repositories, factories, domain events, or a full context map. Those
are internal design facts of the owning service and are not enforced by openKMS. A Domain Service
is therefore not a synonym for an ontology Function: a Function is openKMS-authored logic, while a
Domain Service is an enterprise operation exposed for governed calls.

## Runtime contract

Function source continues to use:

```python
client.external("pricing").post("/api/quotes", payload)
```

The name resolves to a Domain Service. Its deployment decides whether the request leaves the
Function sandbox directly (`http`) or is relayed by the backend to a Kubernetes Service
(`k8s_service`). Secrets are encrypted and never returned by list responses. The path allowlist is
checked by the caller and, for relayed calls, checked again by the backend.

Action webhooks use the same Domain Service registry. The service page reports both Function and
Action consumers, so changing or deleting a service exposes its impact.

## Bounded contexts

A bounded context is a lightweight first-class grouping with a display name, stable API name, and
description. Every Domain Service belongs to one context. The Domain services page lists every
context, including one that has no service yet. Existing registrations are migrated to a
`未归类` / `unassigned` context so the migration does not invent an ownership decision. An empty
`未归类` context is not shown.

Catalog datasets and semantic models are evidence for FDE work, not an automatic context generator.
Foreign-key edges describe data joins, not necessarily ownership or a service boundary. A future
association may link a Domain Service to those Catalog objects once a consumer needs that evidence
in the product.

## API

The registry is served at `/api/ontology/domain-services`:

- `GET/POST /contexts`
- `PATCH /contexts/{id}`
- `GET/POST /`
- `PATCH/DELETE /{id}`
- `GET /k8s-clusters`
- runtime-only `POST /by-api-name/{api_name}/resolve` and `/call`

The old UI routes redirect to `/domain-services`; the runtime and skill use the new API path in the
same release so an existing published Function keeps its `client.external(...)` source unchanged.
