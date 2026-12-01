# Agent Note: Protocol model directory metadata

Status: implemented

## Problem

`GET /v1/models` published only `id`, `object`, `created` and `owned_by`. That is the whole
OpenAI identity contract, but an OpenAI-compatible client also needs the request budget: how
much conversation history the model accepts and how many tokens one completion may produce.
Without it, clients either assume a small default and compact conversations long before the
model is exhausted, or send an oversized request that the provider rejects.

The gateway already owns both facts. `model-specs.ts` registers per-model output limits for
request clamping, and the OpenCode configuration generator carries the same provider context
windows. Neither reached the public model listing.

## Decision

`GET /v1/models` and `GET /v1/models/{id}` add context and output metadata to
the existing entry. The OpenAI module's request-local model catalog serves both
routes and the service probes, so a successful retrieve returns exactly the
object the list published. The catalog preserves existing membership, raw-only filtering and
configured alias-target resolution. Context/output field aliases carry the same
values for clients that recognize different metadata names.

The literal `GET /v1/responses/models` and `GET /responses/models` paths share the list
handler and its permission-filtered catalog. `GET /v1/responses/{id}` retrieves stored
responses. The unversioned list and detail routes accept a query key through the shared HTTP
credential ingress. Header credentials take precedence, and the normalized request goes through
ordinary Gateway Token admission and audit redaction.

Discovery now resolves alias targets through the generation router, including
runtime replacements and normalized exact aliases. A common gateway projection
serves the OpenAI and Gemini limit fields. Optional provider capability metadata
is published when eligible account evidence agrees. Missing or conflicting facts
stay omitted. These facts describe the current model evidence and do not grant an
account permission to generate.

All OpenAI detail paths share catalog lookup and account admission. The Responses
model detail alias uses the same read-only Gateway Token policy as the catalog.
The caller must be authorized for the matched canonical ID before receiving an
account or quota error.
The read-only distinction between unavailable accounts and depleted quota uses the
resolved route and current pool evidence. A general rate-limit wait alone does not prove
quota exhaustion. Listing remains useful for discovery during either condition.
See the [upgrade guide](../../../../docs/upgrade-guides/next/openai-model-detail-availability.md).

The provider's input and output bounds take precedence per account. Discovery reports
the lowest eligible account bound for each dimension, with local specs filling gaps.
This makes the published limit independent of account order and avoids overpromising
when a later request is routed to a more constrained account. The request uses the
selected account's output limit. Keeping input and output separate prevents an input-only
provider descriptor from inflating the generation allowance.

A user alias advertises the limits of the model it routes to rather than the alias name's
unknown family. A client that sizes its budget from the listing therefore matches the upstream
call the alias produces.

Gemini list and retrieve use the same discovery bounds for `inputTokenLimit` and
`outputTokenLimit`. These are catalog-derived limits with local fallbacks.
Gemini detail shares the read-only account and quota check and keeps its native error
envelope with a diagnostic code. Its list remains usable during account and quota outages.
Lookup on Gemini and Anthropic routes selects an exact ID first, then a single
case-folded match. Multiple folded candidates return the existing protocol 404.

The existing `/v1/models/claude` route emits one complete Anthropic-shaped directory
page with `data`, `first_id`, `last_id` and `has_more: false`. Claude detail uses the
shared model limits, capability metadata and read-only account availability check.
Stored model records distinguish an uninitialized profile from a synchronized pool
whose accounts are currently unavailable. Provider release dates are unknown, so
creation time uses the epoch sentinel. The list remains usable for catalog discovery
during account and quota outages.

The D06 follow-up keeps root and `/v1` props/version routes under the proxy guard.
Props reads the same catalog and does not guess capacity for an unpublished model.
Its omitted-model default is the existing `gemini-3-flash`; if raw-only filtering
excludes that ID, the result is an explicit 404 rather than an unrelated model's
capacity. Version identifies this application from its build manifest.

Hermes `agent/model_metadata.py` defines the client discovery order. The HTTP integration fixture sends that sequence directly to the gateway.
Its props response check selects the llama.cpp compatibility branch; subsequent
context lookup requests the named model with `autoload=false`. Its `/version`
check is a vLLM fallback, while `/v1/version` has no confirmed caller in that probe.
The endpoints expose only the adopted discovery contract, not native server
management. No account selection, model loading, upstream call or durable write
occurs, and `total_slots` is only a compatibility placeholder.

## Alternatives considered

- Publishing only the four OpenAI fields keeps the response minimal, but preserves the bug this
  change fixes: every client has to hard-code Antigravity model limits.
- A single hard-coded context constant for all models is simpler, but over-reports Claude's
  smaller window and under-reports Gemini's larger one, so clients compact or fail at the wrong
  boundary.
- Omitting the fields for unregistered ids is honest, but a dynamic route would then look like a
  model with no known limits and clients would apply their own unrelated default. The family
  fallback keeps the answer inside the model's own family instead.
- Deriving these values from the OpenCode catalog would make one module depend on a
  client-specific configuration generator. The shared spec catalog is the neutral owner.
- Keeping OpenAI-shaped Anthropic list items would preserve a protocol mismatch with
  the retrieve route. A single native metadata builder prevents that drift.
- Independent probe fallback tables were rejected because list, retrieve and
  props could then disagree about the same model. Publishing an external client’s identity or fabricating a native engine version would misrepresent the gateway.

## Consequences

The model listing now exposes provider facts that must be maintained with the spec catalog. A
model added only by provider discovery gets the family fallback, not a measured window, until
its catalog entry lands. `max_completion_tokens` describes the gateway's clamp, not a guarantee
about the provider's internal limit.

Clients consuming the former OpenAI-only fields on the Claude subroute must adapt to
the native item fields. The [upgrade guide](../../../../docs/upgrade-guides/next/model-directory-metadata.md)
records the field changes. No persisted catalog or account data is rewritten.

## Verification

`src/tests/unit/model-specs.test.ts` covers registered windows and family fallbacks.
`src/tests/unit/openai-retrieve-model.test.ts` checks list/retrieve equality, concrete limit
values and alias inheritance. `src/tests/unit/proxy-controller.integration.test.ts` pins the
complete list payload, and `src/tests/unit/openai-models-http.integration.test.ts` proves both
routes serialize the fields over a real Nest/Fastify surface. Behavior is documented in
[the compatibility reference](../../../../docs/modules/proxy-gateway/compatibility.md).

The D06 follow-up adds negative controls for native Anthropic item/list equality and
unique Gemini folded lookup. Synthetic raw catalogs exercise empty pages, exact-name
collisions, unknown names and route guards. The shared Nest/Fastify model HTTP fixture
covers both protocol directories; known Gemini limits are pinned independently to
registered specs. No live provider model directory or installed SDK acceptance is claimed.

The D06 probe follow-up adds guarded root/version aliases, exact unknown-model
errors, alias-specific limits and a loopback HTTP discovery sequence based on
the official Hermes consumer. See the implementation evidence (local artifact `d06-model-probes-status.md` in the 2026-11-07 review collection)
for executed checks and installed-client limits.
