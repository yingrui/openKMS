# Chamber (hosted apps)

**Chamber** hosts HTTP UIs registered against a Kubernetes **Service**. They open via an iframe that proxies through the API server. openKMS authenticates the user and forwards identity headers; the Service does not need its own sign-in.

**Registering is the only state.** There is no draft, publish or version step: an app is openable the moment it is registered, and editing its Service binding takes effect on the next open. Any app can be hosted — a decision system is one kind of app, not a platform concept.

Experimental **A2UI App Builder** authoring (Source / Design / OntoObjectList) has been **removed**. Future A2UI experiments belong in **Agent Project** sessions, not this product surface.

## Register {#chamber-hosted-services}

| Path | How |
|------|-----|
| `/chamber` → **Register an app** | Three steps inside Chamber: cluster → namespace and Service → app details |
| Console → Kubernetes → cluster detail | **Register in Chamber** on a Service row (a shortcut when you already know the Service) |
| Skill | `kubernetes register-app …` or `apps create --bindings-json '{"k8s":{…}}'` |

Requires **`console:kubernetes`** and **`ontology:write`** (`template_id=module`). Without them the gallery offers no
button, and `/chamber/new` explains which permission is missing instead of showing a form.

**The wizard registers; it does not deploy.** Its three inputs are the three things the backend needs (a cluster, a
namespace, a Service), and its last step names the app — `name`, `api_name` (checked against the backend's
`^[a-zA-Z][a-zA-Z0-9_]*$` as you type, and again for uniqueness), port and an optional description. Submitting opens the
app rather than returning to the list, because that is what registering was for. A cluster that cannot be reached, a
namespace with no Services and a namespace that has none are three separate sentences on step 2 — an unreachable cluster
used to render as an empty Service list, which reads as "nothing here to register".

## Run

The **Chamber** app (`/chamber`):

- List / manage: `/chamber`
- Run: `/chamber/{id}` → iframe → `GET/POST …/api/chamber/apps/{id}/proxy/`
- Settings (Service binding): `/chamber/{id}/settings`
- Opening runs one `HEAD` through the proxy first: a `502/504` (Service unreachable), `400` (incomplete binding), `401/403` (not authorized) or `404` (not registered) shows a panel naming the target instead of the iframe, with **Check again** and a link to Settings. A probe that cannot answer does not block the app — the frame loads anyway.

**Deep links and WebSocket:** the frame's routes never reach the address bar, so refresh, share and Back return to the app's root, and a WebSocket is not proxied at all. **Open in a new tab** (the ↗ action in the run header) is the escape hatch for both: a real tab carries its own URL and can hold a live connection. There is no line under the frame explaining this — a permanent caveat under every app is noise for the apps that do not have the problem, and the action that solves it sits one click away.

Legacy `/apps` and `/app-builder` routes redirect here. Prefer relative assets or a URL subpath. Settings and Delete are shown only to users with **`ontology:write`** (the same gate the API applies); opening Settings by URL is allowed, the fields are read-only with a line naming the missing permission.

## Chamber identity headers {#chamber-identity-headers}

On every proxied request openKMS sends (UTF-8 percent-encoded):

- `X-Openkms-User-Id`
- `X-Openkms-Username`
- `X-Openkms-User-Name`
- `X-Openkms-User-Email`
- `X-Openkms-User-Admin`

Key tenant data by `X-Openkms-User-Id`. Return `401` when it is missing. Do not expose the Service via Ingress / NodePort for end users.

## API (summary)

| Method | Path | Notes |
|--------|------|--------|
| GET/POST | `/api/chamber/apps` | List / create Chamber apps |
| GET/PATCH/DELETE | `/api/chamber/apps/{id}` | Run doc (any registered app) / update / delete |
| * | `/api/chamber/apps/{id}/proxy[/{path}]` | Session-cookie auth; strip Bearer |

Storage: `chamber_apps` only — `chamber_published_versions` was dropped with the version layer (migration `08327ca4c4fe`), `chamber_apps.status` went with it (`8b7aeb068564`), and the A2UI `app_components` table is gone too.

## Related

- [Kubernetes clusters](kubernetes-clusters.md) — register clusters, apply, register-app, identity contract
- Skill: `references/kubernetes.md`, `apps` CLI (module only)
