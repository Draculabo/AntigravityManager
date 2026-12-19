# Proxy Compatibility Reference

## OpenAI Chat Completions generation controls

Structured Chat and Responses streams remove one enclosing Markdown fence only
when the complete payload parses as JSON and ends normally. A possible fenced
payload is held per choice up to 1 MiB. Larger payloads, malformed JSON, tool
continuations and truncated answers retain their text. Unfenced JSON streams
as soon as the first non-whitespace character rules out a fence.
See [structured stream compatibility](../../upgrade-guides/next/structured-streams.md).

The gateway's `POST /v1/chat/completions` uses `n` as Google's
`generationConfig.candidateCount`. When `n` is greater than one, JSON and SSE responses retain
the choices returned by the selected model, using the upstream candidate indexes. The model
determines which candidate counts it accepts and how many candidates it returns.

The gateway forwards `temperature` and `top_p` only when the client supplies them.
Otherwise, the selected upstream model applies its own sampling defaults.

A `stop` string or string array becomes `generationConfig.stopSequences`. The Claude Opus 4.6
thinking variant omits stop sequences. `maxOutputTokens` is an alias for `max_tokens`. Equivalent
output-limit aliases may appear together. Conflicting values return HTTP 400.

The gateway resolves top-level effort fields in the order `reasoning_effort`, `reasoningEffort`,
`thinkingLevel`, and `thinking_level`, skipping null values. They use the same model and thinking
configuration rules as `reasoning_effort`.

## OpenAI image generation and editing

`POST /v1/images/generations` and `POST /v1/images/edits` accept an integer `n` from 1
to 10 and default to 1. The generation endpoint reads JSON. The edit endpoint reads
`n` and `response_format` from the multipart form.
The gateway schedules that many independent requests, each with an upstream candidate
count of 1. If any image is generated, the response is HTTP 200 and `data` contains
the successful images. If all requests fail, the gateway returns an image-generation error.

Set `response_format` to `url` to receive `data[].url` as a Base64 image Data URL.
The default response returns Base64 in `data[].b64_json`. See the
[upgrade guide](../../upgrade-guides/next/image-generation-output.md) for clients
that previously sent either setting.

## OpenAI audio transcription

`POST /v1/audio/transcriptions` accepts a multipart binary `file` with a filename
and optional `model` and `prompt` text fields. The supported filename extensions
are MP3, MPEG, MPGA, WAV, M4A, MP4, OGG, OGA, OPUS, FLAC, AIF, AIFF, and WebM.
A file may contain at most 15 MiB.
The gateway returns HTTP 400 for missing or invalid input and HTTP 413 for an
oversized file.

Omitting `model` or sending `whisper-1`, `gpt-4o-transcribe`, `gpt-4o-mini-transcribe`
or `gemini-2.0-flash-exp` routes to `gemini-3.8-flash-high` unless overridden by a
configured model alias. The resolved model must be a Gemini Flash text model outside
the Lite and image variants. A missing or blank `prompt` uses
`Generate a transcript of the speech.`
Other multipart fields do not select the response format or change transcription.

On success the gateway returns HTTP 200 with `{"text": "..."}`, `X-Mapped-Model`, and
`X-Account-Email` when available. It joins visible text parts from the first candidate.
An empty result or a short response asking for the audio is an upstream failure.
Errors use `{ "error": { "type": "...", "code": "...", "message": "..." } }`.
Provider HTTP 400, 404, 413, 429 and 503 can be returned after retry handling. The route
uses the gateway's existing retry and account-selection policy. See the
[upgrade guide](../../upgrade-guides/next/audio-transcription-errors.md).

## Legacy OpenAI text completions

`POST /v1/completions` requires an explicit `model`. It accepts one output token limit using
`max_tokens`, `max_completion_tokens`, `maxCompletionTokens`, `maxTokens`, `max_output_tokens`
or `maxOutputTokens`. It accepts `n`, `stop` (a string or string array), `seed`,
`presence_penalty`, `frequency_penalty`, `temperature` and `top_p`. Candidate availability
depends on the selected upstream model. The Claude Opus 4.6 thinking variant omits stop
sequences.

Non-streaming responses project every returned candidate to `choices[].text`. Streaming
returns the primary candidate as `text_completion` events with `choices[].text`, followed
by `data: [DONE]`. The route accepts a `session_id` hint through the existing session
resolution rules. See the [upgrade guide](../../upgrade-guides/next/legacy-text-completions.md)
for clients that used the implicit model or parsed Chat Completion deltas.

## Gemini query credentials

Gemini HTTP routes under `/v1beta/` and `/upload/v1beta/` accept a query `key` when the existing
header credential parser finds no credential. Bearer, `x-api-key` and `x-goog-api-key` retain
their current precedence. An incorrect but recognized header credential is not replaced by a
query credential. Authentication still validates the selected key using the normal proxy guard.

The HTTP ingress resolves a non-empty query key before compressed-body admission or audit
identity capture and normalizes it into the existing header path. Equivalent header/query keys
therefore retain the same tenant, signature/cache and Thought ownership. Different keys remain
separate. Without a header credential, Gemini model list, detail and both generation actions
validate the first non-empty `key` value. A rejected key does not fall through to a later value.
Other eligible HTTP routes return HTTP 400 for repeated query keys. Responses WebSocket upgrades use the single-key rule on their
[own route](#responses-requests-and-durable-history). Management and OpenAI HTTP routes use headers.

Credential parameters are redacted in stored audit metadata, historical read projections, cURL,
HAR and diagnostics. Ordinary request payload properties named `key` remain ordinary content.
Redaction does not erase credentials from historical database files or backups. See the
[gateway security reference](security.md#query-credential-metadata).

## Gemini model listing and detail

`GET /v1beta/models` returns the full visible catalog in `models`. It ignores `pageSize` and
`pageToken` and omits `nextPageToken`. Each item's `displayName` prefers the account catalog's
display name, then the built-in name, then the model ID. `maxTokens` repeats `inputTokenLimit`
and `maxOutputTokens` repeats `outputTokenLimit`.

`GET /v1beta/models/{model}` returns the same model fields as the list. For a known model in
a synchronized account pool, an unavailable route returns HTTP 503 with `error.status`
`UNAVAILABLE` and diagnostic `no_available_accounts`. Exhausted quota returns HTTP 502 with
`error.status` `UPSTREAM_ERROR` and diagnostic `no_quota_accounts`. Both diagnostics are in
`error.gateway_error.error_code`. A profile without account model records can still retrieve
built-in model metadata. The listing remains available during either account-pool condition.
See the [detail upgrade instructions](../../upgrade-guides/next/openai-model-detail-availability.md).

## Gemini non-streaming generation

`POST /v1beta/models/{model}:generateContent` accepts a Gemini body at the top level or inside
`request`. Omitting `:generateContent` selects the same action. The gateway returns HTTP 400
with `error.status` `INVALID_ARGUMENT` when the selected body lacks a valid `contents` array.

The JSON response includes at most the first upstream candidate, at index `0`, and retains
the request's usage metadata. Successful responses include `X-Account-Email` when the account
has an email, `X-Mapped-Model`, `X-Upstream-Model`, `X-Session-Id`, and `X-Antigravity-Session-Id`.
Both session headers carry the same value. See the
[upgrade guide](../../upgrade-guides/next/gemini-non-streaming-generation.md).

## Gemini streaming generation

`POST /v1beta/models/{model}:streamGenerateContent` accepts the same top-level or wrapped
request body and returns HTTP 400 `INVALID_ARGUMENT` when `contents` is invalid. Successful
SSE responses include the account, mapped model, upstream model and session headers described
above, plus `X-Accel-Buffering: no`.

If a connection error interrupts a stream after eligible partial output, the final candidate
includes `gatewayInterrupted: true` and a `gatewayError` object with `type`, `message`, and
redacted `raw` text. The terminal frame can include the most recently observed usage metadata.
An early EOF without a transport error can still produce an interruption frame.

## Fallback diagnostics

OpenAI, Gemini and Anthropic Messages responses include `x-antigravity-attempts` and
`x-antigravity-fallback: true` when more than one upstream operation has started and at
least one has failed before headers are sent. Successful cache creation followed by
successful generation does not count as fallback. Streaming headers describe the state
at first output; later failures cannot revise headers already sent.

Traffic Monitor distinguishes total attempts from failed attempts. A completed request
receives a recovery indicator only when its retained attempt records contain a failure.
The detail summary identifies a successful attempt after the final recorded failure.
Dropped audit writes can leave fewer retained attempts than the response headers report.
HTTP 403 responses containing `SERVICE_DISABLED` or a disabled-API message are classified
as upstream errors in audit presentation; ordinary credential failures remain authentication
failures. This classification does not change retry or account-selection policy.

## Anthropic Messages requests

`POST /v1/messages` validates the model, message structure and supported options before
dispatching generation. Invalid payloads receive HTTP 400 with Anthropic error type
`invalid_request_error`.

- Use one of `max_tokens`, `maxTokens`, `max_completion_tokens` or `maxCompletionTokens`
  to request an output limit. The selected model's normal generation limits still apply.
- Effort is read from `output_config.effort`, then `thinking.effort`, then the first supplied
  top-level alias in this order: `thinkingLevel`, `thinking_level`, `reasoning_effort`,
  `reasoningEffort`, `effort`. `thinking` accepts `budget_tokens`, `budgetTokens`,
  `max_tokens`, `maxTokens` and `budget` for the requested budget. Model routing and the
  gateway's thinking controls determine the effective settings.
- On image models, `size` selects the aspect ratio and `quality` selects the image resolution
  through the gateway's [image generation options](#openai-image-generation-and-editing).
- This route omits `stopSequences` from the Google generation request. Senders that rely on
  a client-supplied `stop_sequences` value can follow the
  [upgrade instructions](../../upgrade-guides/next/anthropic-messages-stop-sequences.md).

Provider-backed JSON and SSE responses include `X-Account-Email`, `X-Mapped-Model` and
`X-Upstream-Model` when the gateway has those values. The mapped model is the gateway's route
target, while the upstream model is the ID sent on the successful provider attempt.

## Model routes, variants and capability evidence

`proxy.gemini_quota_only` defaults to `false`. When enabled, the gateway routes Claude, GPT
and OpenAI o1/o3/o4 targets to `gemini-3-flash` before adaptive selection. This overrides
configured aliases that target those families, including `auto:claude-opus`. Gemini routes
and model listings stay unchanged. Turning the setting off restores normal alias behavior.

A single `-online` suffix first uses the complete configured alias. If that lookup
misses, the gateway checks the base route or registered variant. Supported search
targets request Google Search through the existing tool compatibility rules.
Unknown or unsupported base names retain their original routing result. The
modifier does not create extra catalog entries.

Enabled model aliases accept generation requests independently of their optional `published`
flag. Existing exact aliases default to published; aliases targeting `auto:*` default to hidden
unless explicitly published. Wildcard patterns and strategy identifiers are never published.
OpenAI, Gemini and Anthropic list/detail routes and OpenAI-compatible probes use this public
projection. Raw-only mode continues to omit aliases. Hiding a rule does not remove an independently
advertised physical model with the same ID. If its automatic replacement is unavailable, that
physical entry retains its own descriptive limits.

When account model data is present, discovery lists models from that data and explicitly
published aliases. The built-in catalog is used before account model data is available.
The gateway rejects retired Gemini 1.x and 2.x text models, Claude models earlier than 4.6,
and disabled upstream placeholders. Image models are evaluated independently. An explicit
alias can reuse an older request name if its resolved target is still supported.

**API Proxy > Model Mapping** edits aliases, enabled state, publication and routing strategy.
Changes use the shared service configuration owner and apply to subsequent requests without a
gateway restart. Existing Sonnet/Opus selectors edit the same alias list and preserve publication.

Automatic targets are opt-in rule targets, never injected replacements or upstream model IDs:

| Target                  | Selection                                                                                                                                                                                                  |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auto:background`       | Prefer eligible versioned Flash Lite, then low or extra-low Flash, then Gemini 3 Flash Agent. To accept the preview name, map `gemini-3.1-flash-lite-preview` to this target.                              |
| `auto:gemini-flash-low` | Highest-version eligible physical Flash with the requested tier, defaulting to Low. Registered recipes, explicit tier names and client effort retain their existing precedence. Image models are excluded. |
| `auto:claude-opus`      | Eligible Opus 5.5, then Opus 4.6. No Sonnet fallback.                                                                                                                                                      |
| `auto:claude-opus-4-7`  | Eligible Opus 4.7, then 4.6, then 5.5. No Sonnet fallback.                                                                                                                                                 |

Selection reads positive provider/quota evidence from currently eligible accounts, including
quota, cooldown, capability and OAuth restrictions. It performs no refresh, lease or credential
write. No matching candidate produces the existing no-available-accounts failure, rather than
an invented physical fallback. Normal generation and count requests resolve once and preserve
the physical target through retries. Existing request/physical-model diagnostics identify the
chosen model. A published automatic alias without an eligible target is omitted from discovery;
it can become visible again when the pool becomes eligible.

OpenAI model list/retrieve keep their identity fields and resolve context and output limits
through the generation router. Configured replacements, equivalent aliases and runtime
retirement rules select the same target for discovery. Provider-declared `display_name`,
`supports_images`, `supports_thinking`, `thinking_budget`, `recommended` and
`supported_mime_types` appear when eligible account evidence agrees. Numeric thinking
budgets are published for budget-based models. Missing or conflicting capability facts
are omitted. `capability_source: provider-catalog` identifies provider-derived metadata.

For each eligible account, the input limit comes from the advertised model's `maxTokens`
and the output limit from `maxOutputTokens`. A missing limit uses the relevant local model
specification for that account. Discovery publishes the lowest value per limit across the
eligible accounts. Generation applies the selected account's output limit with its existing
request and model constraints. A missing output limit falls back to local output specs.
Context metadata is published as `context_length`, `max_context_length`,
`max_input_tokens`, `input_token_limit`, `max_model_len` and `max_tokens`. Output
metadata is published as `max_completion_tokens`, `max_output_tokens` and
`output_token_limit`. The fields within each group are
identical; model metadata's `max_tokens` does not change the generation parameter's
output-limit meaning. List, retrieve and service probes share the same catalog.

`GET /v1/models/{model}` and its aliases `GET /v1/model/{model}`,
`GET /v1/responses/models/{model}` and `GET /responses/models/{model}` match the
model ID after trimming whitespace and an optional `models/` prefix. They prefer
an exact match and accept a unique case-insensitive match. An absent or
unauthorized model ID returns HTTP 404 with `error.code: "model_not_found"`.

The detail routes inspect the current account pool for the resolved model. An empty
admitted pool returns HTTP 503 with `error.code: "no_available_accounts"`. When every
admitted candidate is known to have exhausted quota for the resolved model, the
routes return HTTP 502 with `error.code: "no_quota_accounts"`. This read-only check
uses the cached account and quota state.
See the [upgrade guide](../../upgrade-guides/next/openai-model-detail-availability.md)
for clients that use model detail for discovery.
Gemini list/retrieve use the same discovery limits for `inputTokenLimit` and
`outputTokenLimit`, including configured alias targets and local family fallbacks.
They do not report a live provider entitlement or measured token count. Gemini and
Anthropic lookup select an exact catalog ID first, then a unique case-folded match;
ambiguous matches return 404. Gemini also accepts the existing `models/` name prefix.

`GET /props` and `/v1/props` expose llama.cpp-compatible discovery metadata.
The optional `model` query is one non-empty string, matched exactly against the
published OpenAI catalog. Omission selects `gemini-3-flash`; an unavailable default
or explicitly unknown model returns the existing `model_not_found` 404 envelope.
An empty or repeated `model` returns 400. Other query fields, including Hermes's
`autoload=false`, do not cause model loading or any other runtime mutation.
`default_generation_settings.n_ctx` and `n_predict` contain the selected model's
context and output limits; `model_alias` is its public ID, including a requested
alias. `total_slots: 1` is a compatibility placeholder, not measured concurrency.

`GET /version` and `/v1/version` return the application package's actual `version`,
with its package name in `app` and `name`. All four discovery routes use the normal
proxy guard, including configured API key and network policy. They acquire no
account lease, perform no upstream requests and write no persistent state.

Hermes probes `/v1/props` then `/props` and recognizes this response as its llama.cpp
compatibility branch. Its context query requests `/props?model=...&autoload=false`
and can read the existing model list/detail routes. `/version` is its vLLM detection
fallback; `/v1/version` is an additional compatibility alias. These discovery
responses do not advertise the full native llama.cpp or vLLM administration APIs,
nor do they establish installed-client or real-provider acceptance.

`GET /v1/models/claude` returns one complete page with `data`, `first_id`, `last_id`
and `has_more: false`. It supports catalog discovery during account or quota outages.

`GET /v1/models/claude/{model}` returns the model ID, display name, input and output
token limits and available capability metadata. The display name uses the account
catalog when available, then the built-in name and model ID. The epoch creation date
indicates unknown provider release time. `max_tokens` on this gateway object is an
input capacity alias. Use `max_output_tokens` or `output_token_limit` for the output cap.

The lookup checks gateway token visibility before inspecting account availability.
It returns HTTP 503 with `error.code: "no_available_accounts"` for a known model with
no admitted account and HTTP 502 with `error.code: "no_quota_accounts"` when every
capable account has exhausted quota. A profile with no account model records can
still retrieve built-in model metadata. See the
[detail upgrade instructions](../../upgrade-guides/next/openai-model-detail-availability.md).

Model requests resolve user rules in this order: exact configured alias, a unique
case-folded alias, a unique Claude-normalized alias, runtime deprecation forwarding,
the most specific wildcard, the existing Anthropic family setting, built-in
or canonical mapping, then passthrough. Exact aliases remain case-sensitive and
win before equivalent lookups. Wildcards rank by the number of non-wildcard
characters and use configuration order for ties. Equivalent aliases that point to
different targets fail explicitly instead of selecting one by iteration order.

Name normalization trims surrounding whitespace before removing a leading
`models/` path segment. Claude comparison additionally removes a leading
`anthropic/` segment, folds case and replaces dots with hyphens. Known trailing
Claude `[1m]`, `[200k]` and `[128k]` markers are context hints for route matching.
The original exact configured spelling takes priority. The resolved model retains
its actual context ceiling. Anthropic requests merge the gateway's required Beta
flags with supported client flags, deduplicating them. The context-1m flag is
admitted only for a resolved model with a locally declared million-token window.
Unknown names
still pass through with their capability unknown. A configured physical target is
not fed back through its public alias.

A bare tiered family resolves only against physical candidates advertised by the
selected account. With no effort it prefers `tiered`, then `medium`, the lowest
candidate above `low`, `low`, and finally the family's advertised fallback.
Explicit effort is normalized for surrounding whitespace, case and underscores:
`extra-low`, `min`, `minimal` and `lite` select the lowest tier;
`x-high`, `xhigh`, `max` and `extreme` select `high`. An unknown effort returns
HTTP 400 before account selection. Explicit physical tier IDs are not changed by
request effort.

OpenAI's `reasoning_effort: "none"` leaves the routing tier unspecified. The
selected thinking budget follows the configured gateway or client control policy.

Account availability and physical binding preserve explicit tiers. A missing
explicit tier does not select another tier merely because the account advertises
it. Registered public presets retain their defined physical recipes, including
Gemini 3.5 Flash Low through `gemini-3.5-flash-extra-low`. The retired
`gemini-3.1-pro-high` and `gemini-pro-agent` IDs are excluded from discovery even
when a cached account advertises them. Direct requests and aliases pointing to either ID
return HTTP 404 before account selection. Registered automatic Flash routes retain their physical
`tiered` ID and adaptive budget regardless of request effort. Fixed High profiles
do not bind to automatic profiles merely because both are registered as High.
Explicit provider retirement rules retain their existing registered-recipe safety check and may
name a replacement tier. Bare-family nearest-tier selection remains available.
The OpenAI, Gemini and Anthropic model directories omit a registered default
preset when every loaded account has a catalog and none contains a compatible
physical route. Raw quota mode still lists advertised physical IDs.

Capability failures are scoped to an account and known model family for 900
seconds. A failure on account A does not block account B, and a denial for one
family does not block another model on A. The record is enforced even when an
account's catalog is missing, survives an ordinary account-cache reload, and is
cleared only by matching generation success or expiry. A catalog or quota refresh
is not positive generation evidence.

Status codes alone do not establish incapability. The gateway records only
structured model reasons or explicit text naming the current physical model.
Project, endpoint, authentication, validation, security-policy, tool and schema
failures remain with their existing owners. Ambiguous 404 and all 403 credential
or account-validation responses do not create a capability denial.

When initial account selection fails and every account admitted for the requested route
has an active capability denial, the 503 message identifies model support or access as
the cause. Empty pools and missing evidence retain the general availability error.
An upstream 429 cooldown still takes precedence.

## Account Scheduling and Stream Completion

Chat, Responses, Anthropic and Gemini evaluate the actual generation request
before regional failover. On an upstream 503 or 529, or a 408 or other 5xx with
explicit overload evidence, the gateway can reduce `HIGH` to `MEDIUM` and a
Gemini `-high` model to its `-medium` sibling. Adaptive or greater-than-4000
thinking budgets and unbounded thought options become 4000 when the existing
output limit leaves at least 1024 tokens for output. These rules also apply to
explicit client thinking controls. Quota errors and 429 retain their rate-limit
behavior.

A 503 or 504 that reports model capacity exhaustion can promote a bare Gemini
Flash or Pro family or a low, medium or tiered Gemini route to its high target.
An eligible capacity promotion takes precedence over thinking reduction. Image
requests are excluded. A physical model change requires an available target on
the current account and a request without a model-bound cached resource.

When generation on a Gemini `-xhigh` route returns HTTP 400 with the upstream
message `Thinking level is unsupported`, the gateway can retry its `-high`
sibling and set an existing thinking config to `HIGH`. The fallback requires
the same model eligibility and cache checks as overload recovery. Explicitly
disabled thinking and the existing output limit are preserved.

Each transformation is allowed once per logical request across account,
endpoint and protocol fallbacks. The additional send uses the affected account,
session, endpoint, proxy and headers. Admission checks account eligibility,
cancellation and the original deadline. A failed retry returns to the existing
failure policy. A returned stream is never replayed by this recovery path.
The `overload_thinking_retry` diagnostic records the transformation and actual
wire model and thinking setting.

Anthropic `messages/count_tokens` estimates mapped input locally, with source `estimated`
and reason `anthropic-local`. Structured counts include recoverable Thought Store
history from the current session. Counting does not ingest submitted turns or
establish a generation capture anchor. Normal cache access bookkeeping still applies.
It uses no provider account or upstream request. A model-scoped
gateway token still requires an allowed `model`. Other authenticated callers may omit `model`
and use the local Claude Sonnet 4.6 mapping for structured input. For string-valued `messages`,
the gateway estimates the compact request JSON. For explicit inline PNG blocks, the count
uses the decoded byte length after base64 and size checks. File resolution, schema conversion
and tool-history validation still apply to structured input. Generation continues to validate
PNG file structure before sending an upstream request.
Its count includes submitted historical images even when generation's send window is enabled.
Unavailable local media coverage returns 503; local estimation does not imply generation
access, provider eligibility or a successful model request.

Gemini token-count responses admit only nonnegative safe integers from upstream; zero is valid.
An unusable upstream count follows the existing operational-fallback policy. The internal
count endpoint only accepts contents/model. Requests whose system instructions, tools or
tool configuration are outside that coverage return a complete local estimate with
`X-AGM-Count-Tokens-Source: estimated` and reason `upstream-contents-only`, even when the
contents count succeeded. The contents-only upstream number is not a full request count.
A local estimate with unknown media coverage fails with 503 instead of reporting a partial
total as complete. Valid upstream counts can still cover that media. These heuristics are
neither provider usage/billing nor a hard model-window measurement.

Native Gemini `countTokens` accepts a top-level `contents` array or a body wrapped in
`generateContentRequest` or `request`. Both the colon and slash paths use the same parser.

Native Gemini token counting propagates downstream cancellation to account selection,
retry grace and upstream count transport. Cancellation cannot produce an estimated 200,
commit account affinity or accept a late count as success. A stopped requester releases
its waiter even if a substituted dependency fails to honor abort; the real transport
also receives the signal. File expansion and synchronous conversion remain non-preemptive.

Ordinary generation and token-count operations stop rotating after two distinct
accounts have returned HTTP 429 without a parsed retry hint or explicit durable
quota signal. The first account counts toward this budget. Image scheduling uses
its existing independent policy. Hint-bearing and hard-quota failures do not
consume this transient budget; the existing outer attempt limit still applies.

When another ordinary candidate is selected after HTTP 429 in the first round,
the shared retry owner waits 50 ms before returning it to the protocol operation.
Other failures retain jittered backoff. Round exclusions are separate from the
request-wide attempted-account history. When no untried candidate remains, a
later round can reuse currently eligible accounts within the original ceiling.
The owner observes the shortest current transient cooldown without clearing
locks: each wait is capped at 30 seconds for a single-account pool and 12 seconds
for a larger pool. A remaining lock after that wait ends selection. Forbidden,
validation-blocked, OAuth-disabled and hard-quota accounts do not qualify for
this waiting; account-first also excludes depleted model quotas.

Text generation in balance and cache-first modes can retry a transfer reset on
the same eligible account once. Cache-first also keeps a committed session for
an unhinted transient HTTP 500, 503 or 529, excluding explicit capacity and quota
failures. This uses the same per-account grace slot and request deadline as rate
limit recovery. A repeated failure returns to normal rotation. Image scheduling,
token counting and performance-first selection do not use this exception.

Ordinary same-account HTTP 429 grace is available once per account and consumes
no normal attempt slot, including Anthropic generation and both token-count
surfaces. Multi-account first rounds rotate; later rounds allow a parsed actual
wait of at most five seconds. Single-account pools allow a parsed actual wait of
at most 30 seconds or, without a hint, `min(3 seconds * normal attempts used, 10
seconds)`. The actual wait includes the existing source buffer. Explicit hard
quota never qualifies for grace. Longer hints use capped normal waiting; existing
shared locks take precedence over shorter computed backoff. Model variants follow
the ordinary policy without changing their request configuration.

Retry waits support cancellation and cannot cross the request's remaining
configured time. That deadline starts with retry-state creation and is not renewed
by grace or round changes. Cached grace tokens are checked against current
eligibility immediately before reuse. Retry selections suppress both cache-first
waiting and the selector's short-pool fallback wait, preventing stacked waits.
The initial selection retains its existing behavior; credential hydration and
initial selection waits can still add latency. This is a retry-wait deadline,
not a replacement for transport or hydration timeouts.

Generation services additionally enforce one `generation_timeout` budget, defaulting to
270 seconds, across service
preparation, account/endpoint waits, cache/session/thinking recovery and returned stream
lifetime. Internal physical sends receive only the remaining timeout. A business deadline
is terminal 504 and does not rotate or penalize another account. Pausing output or sending
heartbeats does not extend it. Client disconnect remains cancellation. The owner releases
timers, listeners and image permits; shared cache/SQLite work retains its own cleanup owner.
Once a streaming upstream attempt starts, deadline diagnostics record the furthest validated
output phase. The phases are `waiting_for_output`, `thinking_only` and `output_started`.
Heartbeats and usage metadata do not advance the phase. The diagnostic records the phase
and the audit request ID when available.

The optional `allow_extended_ttft_budget` switch lets a stream wait for its first
output until the generation deadline. It defaults to off (180 seconds for first
output). Each request snapshots this choice at admission. It cannot extend the
total budget or relax activity and transition timeouts.

The existing `request_timeout` remains the transport limit for non-generation operations,
including account maintenance. It does not shorten generation. The gateway timeout control
edits `generation_timeout`. Custom limits accept whole seconds from 1 through 3600; see the
[upgrade guide](../../upgrade-guides/next/generation-timeout-policy.md) when preserving an
older custom generation limit.

By default, each physical upstream SSE send starts a 180-second initial output window. For serialized
Gemini requests of at least 4 MiB, the gateway reserves additional upload time at 0.8 Mbps
plus 40% headroom, rounded up to whole seconds. Slower observed uploads can increase this
allowance. A native upload finish starts the ordinary initial window without carrying over
unused upload time. HTTP headers,
heartbeat comments and usage-only frames do not satisfy or renew it. Meaningful thought,
text, tool calls or inline media starts the 120-second activity window. Silence then receives
one 180-second transition window. All windows and retries remain capped by the original
absolute deadline. HTTP streaming and WebSocket messages share this policy. A streaming
transport's header wait ends at response headers; its socket timer does not preempt these
body-phase windows. Recovery cancellation retains the same deadline and send counter.

The same logical request counts admitted internal generation sends across account and endpoint
changes, aggregation fallback, and recovery. Once three sends have been admitted, an attempt
whose serialized upstream JSON is at least 4 MiB (UTF-8) is rejected locally with HTTP 503
before transport and without penalizing an account. OpenAI routes report
`generation_replay_limit`. Smaller bodies retain their retry policy. Shared cache creation
and background warmup do not use this counter. Large scoped generation sends do not follow
automatic HTTP redirects, which could otherwise resend their body within one admission.

The per-attempt `Upstream generation stages` debug record includes the elapsed milliseconds
from admission to Node's request upload completion, receipt of response headers, and the first
validated usable model output. Upload completion indicates a local transport event. Reasoning,
heartbeats, and usage metadata alone do not count as usable output. Unobserved stages are null.
These diagnostics do not affect timeouts or the existing response timing headers.

The main HTTP Chat/Responses, Messages and Gemini generation controllers start it before
file/history expansion. Direct service calls start at service entry. Responses WebSocket
starts its per-message budget at dispatch, before transcript admission. WebSocket queue
residence and HTTP body/multipart parsing retain their existing owners. Legacy completions
own the generation dispatch and stream lifetime. Image Chat dispatch and its native Gemini
protocol fallback share one owner; the fallback receives only the remaining budget.

Gateway upstream requests use HTTP CONNECT when an account, application or environment
proxy is selected. Explicit account and application settings take precedence over the
environment. Environment selection honors `NO_PROXY`. Proxy authentication is sent on
CONNECT and HTTPS origin headers travel inside TLS. The gateway bounds CONNECT by the
attempt timeout and keeps a stream's tunnel open until it ends or closes. See the
[proxy upgrade guide](../../upgrade-guides/next/upstream-proxy-connect.md).

Each gateway client owns a bounded transport pool keyed by the complete proxy endpoint
and credential fingerprint. Direct HTTP and HTTPS use separate native agents. The pool
admits 20 active physical requests per proxy identity and retains up to 16 identities.
Each agent has 20 total sockets and at most four idle sockets per destination. Idle
sockets and fully idle pool entries expire after 90 seconds. TCP keepalive uses 60 seconds.
Active streams retain their admission slot until end or close. Saturation returns a local
503 before creating a physical attempt and preserves account health. Proxy changes use
a different entry while earlier requests finish. Gateway shutdown cancels active work
and destroys the client's agents.

Internal sends use the gateway's generated HTTP User-Agent. Extra headers cannot replace
it through another casing. Legitimate protocol headers, including `anthropic-beta`, retain
their protocol contract. A recovery that reuses a transport snapshot retains its captured
identity.
A response save admitted before timeout can finish under its persistence owner. See the
[upgrade guide](../../upgrade-guides/next/generation-deadline.md).

Generation sends the account's project in the body when available. The generation service
permits one body retry without it for the known Code Assist license rejection or an error
that identifies the submitted project as invalid, missing or denied. Account rotation retains
each account's project and shares the original downgrade allowance. The execution signal
carries that allowance across image protocol fallback. The image adapter accepts the known
license rejection or a transport-validated consumer denial only while the allowance remains.
An unmatched project message or a status outside 400/403/404 preserves the original failure.

OpenAI stream establishment rejected with ordinary HTTP 429 enters this shared
rotation policy rather than issuing a non-stream request on the same account.
Other existing establishment fallbacks remain. All-rate-limit failures retain
429 semantics; mixed failures retain the last non-rate-limit diagnostic.

Ordinary operations snapshot their potential model-capable account pool before
entering the loop. Pools of zero or one account have three normal attempt slots;
larger pools have `pool size * 2`, bounded to 4–12 slots. The snapshot excludes
validation-blocked accounts and accounts whose OAuth refresh is disabled. It
includes temporarily cooled or quota-depleted potential accounts, so those
temporary states do not redefine the ceiling; each selection still enforces
current eligibility and locks. The snapshot loads the local account cache when
empty, without hydrating credentials or discovering projects. Image operations
retain their existing three-slot ceiling.

The ceiling is an upper bound, not a guaranteed send count. The two-account
generic 429 stop, current locks, cancellation and retry-wait deadline can end an
operation earlier. Grace remains separate from normal sends and cannot renew the
ceiling. Image scheduling, permits and grace keep their existing independent
behavior. Session and account-first affinity commit after upstream success; see
[account leases](account-leases.md#successful-account-affinity) for commit points,
concurrent failure protection and lifecycle limits.

Eligible accounts are selected with bounded model-quota weights when `proxy.quota_aware_scheduling_enabled` is true (the default). Each account's resolved upstream model selects its quota snapshot. A reported quota percentage below 25 or an unknown value has weight 1, 25–74 has weight 2, and 75 or above has weight 3. Existing model-capability, health, cooldown, and session-affinity rules still run before weighted round robin. The quota snapshot is only a preference: it never makes an ineligible account eligible and does not reserve capacity. Setting the switch to false restores equal-weight selection.

Synthetic OpenAI Chat and Responses streams created from a completed non-stream response preserve reasoning before visible text. Chat emits `delta.reasoning_content`; Responses emits reasoning summary events. Live streams retain previously emitted content when the upstream connection is interrupted. See [partial-output interruption](stream-tool-compatibility.md#partial-output-interruption) for protocol-specific termination and eligibility. Once any response event has been sent, the gateway does not replay the request against another account because that could duplicate visible output or tool calls.

Responses reports interruptions through `response.failed` and excludes failed responses from completed history. An entirely empty native Gemini stream raises its existing empty-stream error. Anthropic retains its preflight retry behavior before mapped output. See [streaming liveness and backpressure](stream-tool-compatibility.md#streaming-liveness-and-backpressure) for heartbeat and pause behavior.

Gemini `generateContent`, `streamGenerateContent` before SSE delivery, and `countTokens`
preserve a typed upstream HTTP error status in the 400–599 range. Their JSON error
contains that numeric code and the existing Gemini status mapping. An unusable provider
HTTP error status produces 502; message text cannot override the status. Transport
failures without an HTTP response follow the classification below.
Local validation and account-admission exceptions retain their own HTTP
status and the existing account-pool `Retry-After` behavior. Unclassified local
exceptions remain HTTP 500.

Native Gemini `streamGenerateContent` sends each generation response as a top-level Gemini
object in the SSE data field. The gateway unwraps the internal upstream response envelope
so clients can read candidates, usage, model version and response ID directly.

## Upstream transport failures

Before response delivery, all four protocol boundaries preserve valid upstream
HTTP statuses and local validation/admission exceptions first. Without a provider
HTTP response, recognized timeout errors produce 504; connection, DNS/network
and interrupted-transfer failures produce 502. Known transport codes take
precedence over message text. `ECONNABORTED` from Axios is a timeout;
`ERR_CANCELED`, `ABORT_ERR` and `AbortError` retain cancellation identity.

The client carries only a classified transport category in its typed upstream
error. Native clean errors retain their string code and abort name without
retaining request/configuration graphs. Legacy errors with no known code use
message fallback, including `timed out`, deadline and body-read reset wording.
Unclassified errors retain the owning protocol's existing fallback. Local
cancellation keeps its existing 500
projection and cannot become 504 merely because its message mentions timeout;
an actual upstream HTTP 499 is preserved. This does not introduce a new local
499 contract or alter account/endpoint retry budgets. Anthropic alone retains
its existing typed upstream 403 to public 503 compatibility mapping.

## Public HTTP error messages

Generation HTTP errors in OpenAI Chat/Responses, Anthropic Messages and Gemini
use the shared diagnostic text redaction rules for authorization values, named
credentials, URL credentials/query secrets, email addresses and local user names.
The complete redacted message is limited to 2048 UTF-8 bytes, including its
truncation marker, without splitting a Unicode code point. Empty messages become
`Request failed.`. Validation and unresolved-file messages use the same projection;
file error codes and parameter paths retain their existing meaning.

Status resolution uses the original error before text projection. Top-level
envelopes, Retry-After and the Anthropic upstream-403 exception remain unchanged.
The original Error is not mutated or serialized wholesale into the response.
OpenAI/Anthropic endpoint logs redact their message and complete stack separately;
the public message limit does not truncate diagnostic stack frames.

Generation SSE error messages use the same policy; see
[stream error projection](stream-tool-compatibility.md#public-stream-error-messages).
Responses WebSocket errors share message projection and HTTP-style classification.
Public text also removes embedded stack frames and recognized absolute local paths.
Auxiliary APIs and diagnostic captures retain their owning boundaries. The gateway
does not copy arbitrary provider payloads or tool arguments into error envelopes.

## HTTP error classification and local fields

OpenAI compatibility errors classify public 4xx responses as
`invalid_request_error`, except 429 as `rate_limit_error`; public 5xx responses
use `server_error`. This is the gateway's fallback classification, not a copy of
arbitrary Google error types. Actual HTTP status continues to take precedence
over free-form error wording.

Anthropic HTTP types follow the
[official error table](https://platform.claude.com/docs/en/api/errors):

| Public HTTP status | Anthropic error type                                          |
| ------------------ | ------------------------------------------------------------- |
| 401 / 402 / 403    | `authentication_error` / `billing_error` / `permission_error` |
| 404 / 409 / 413    | `not_found_error` / `conflict_error` / `request_too_large`    |
| 429 / 504 / 529    | `rate_limit_error` / `timeout_error` / `overloaded_error`     |
| Other 4xx / 5xx    | `invalid_request_error` / `api_error`                         |

Type selection occurs after the existing Anthropic upstream-403 to public-503
projection. Such an error remains HTTP 503 / `api_error`, while a local HTTP 403
uses `permission_error`.

Known local OpenAI validation failures add gateway-owned machine fields:

| Failure                   | `error.code`                      | `error.param` |
| ------------------------- | --------------------------------- | ------------- |
| Schema validation         | `invalid_request_schema`          | `null`        |
| Tool history association  | `invalid_tool_history`            | `null`        |
| Tool choice configuration | `invalid_tool_choice`             | `tool_choice` |
| Conflicting output limits | `conflicting_output_token_limits` | `null`        |
| Unsupported model effort  | `invalid_model_effort`            | `null`        |

`null` means the gateway has no single precise public parameter path; it does
not parse one from the message. A validated Google status enum supplies OpenAI's
provider error code with `param: null`; an unknown status string stays private.
Other errors keep code/param absent. Existing file-reference and Responses history
errors retain their own specific code/param contracts.

Gemini preserves the validated provider status and exposes at most eight public
`google.rpc.ErrorInfo` identities from recognized Cloud Code domains. Only a bounded
uppercase reason and the domain are projected; metadata, help links and unknown
detail types remain private. Bare/wrapped provenance and a 32 KiB UTF-8 diagnostic
message limit with a truncation flag remain available on the internal typed cause.
Generation error replies and SSE headers reuse a safe existing Fastify request ID
as `X-Request-Id`; Anthropic HTTP errors also include `request_id`. Arbitrary request
headers do not define a new public identity.

## System prompt normalization

The gateway registers built-in compatibility rules at two points. OpenAI Chat
applies request rules before mapping. Claude system blocks, initial OpenAI
system/developer blocks, Responses instructions and native Gemini system parts
use the ordered system-text rules while building the upstream request. Only initial
contiguous system/developer messages enter the initial instruction; later reminders
remain at their original conversation position. User-supplied repetitions and
dynamic dates, paths, UUIDs and request/session identifiers remain significant.

Exact standalone Claude Code and Claude Agent SDK identity templates map to
`You are a coding assistant.`. Other recognized
English attributed identity heads can become `You are an AI Agent.` only when
they contain an identity opening, an agent/assistant/AI noun and an adjacent
attribution verb. Recognition covers at most the first four sentences and 8192
UTF-16 code units of each system block; version decimal points do not count as
sentence endings. Comma and semicolon continuations retain their delimiters and
surrounding text.
Ordinary business roles, quoted identities and later mentions are preserved.

The OpenCode interactive CLI agent and CLI tool identity templates also become
`You are an AI Agent.` when they open a system block. The gateway keeps the
following instructions and maps tool declarations as usual.

When the complete Codex CLI default first line opens a system block, its first
sentence becomes `You are a coding assistant.`. The remaining sentences, project
rules, skill descriptions and tool declarations follow their existing mapping.

Billing cleanup removes complete `x-anthropic-billing-header:` lines from
unprotected system text. The complete client security-testing template from the Antigravity
client samples is also removed from unprotected system text, with or without
`authorized` in its opening. Matching requires the known policy body and preserves
neighboring instructions, including a following `# Harness` section. When only the
template remains, its empty system part is omitted. Matching retains original
line offsets. Markdown code fences honor
their delimiter width/character, including unclosed fences; inline code,
blockquotes, XML comments and explicit quote/example/code/pre regions remain
unchanged. No global trim, blank-line collapse or placeholder/ID replacement runs
after cleanup. Ordinary user/tool input and signed/thought history are excluded.
Literal `[undefined]` remains data, and mapper cleanup does not mutate argument
objects by recursively deleting optional properties.

An enabled global prompt is prepended as one dedicated section by its owning
mapper. Configured whitespace and caller repetitions remain intact, including
quoted matches and matching section tags. Caller text cannot suppress configured
injection by substring equality. Existing image-path exclusions remain.
Generation services snapshot this resolved setting before asynchronous account selection.
The same value, including disabled/null, reaches account/project fallbacks and stream
establishment; a subsequent logical request observes saved changes. Direct mapper and
count callers retain their explicit current-configuration behavior. Native envelopes keep
static configuration before dynamic contents in deterministic construction order.

These rules describe local request transformation. They do not establish a live
provider rate-limit, WAF or cache improvement.
See [complete context observation](inline-media-and-thought-history.md#complete-context-observation)
for bounded transformation metadata and exact physical-send byte/estimate diagnostics.

## Generation history admission

Chat, Responses, Messages and native Gemini generation reject histories with no
effective business input, an unanchored assistant start or missing tool results
before account selection. Initial system/developer instructions alone are not
business input. Media and actual tool exchanges remain eligible; call/result
identity is checked by the existing association owner. Cancellation and native
signature/model validation retain their precedence.

Supported anchored assistant prefill keeps its role and exact text. Only a
non-image Gemini target receives one `.` user tail in a temporary outbound
copy. Claude and other targets keep their tail. Repeated preparation is
idempotent; signed/thought turns retain whitespace companion parts. The gateway
does not insert dummy thinking or `Continue` for empty history. OpenAI Chat and Responses
add `Continue the task.` before a leading model turn. Messages and native
Gemini preserve the leading turn. Count-token requests bypass generation
admission and both generation-only adapters, and still send only contents
upstream.

The shared Antigravity generation executor normalizes outbound tool history for
all protocol adapters. It canonicalizes `call` IDs that are missing the
separator before a numeric or hexadecimal suffix, merges adjacent unsigned
pure model tool-call turns and result-only turns, and folds plain model commentary
between a tool call and its result into the call turn. A commentary turn containing a thought or either signature spelling stays in place. Result-only turns use
`model` for Gemini targets and `user` for Claude targets. OpenAI and Messages map text
tool results to `functionResponse.response.output`. Native Gemini preserves
the supplied response object.

The executor also rewrites the known Pi `codemode`, OpenCode tool-guideline,
DSH browser-context and Codex desktop prompt fingerprints. It applies the same
targeted rules to function tool
descriptions without changing function names or parameter schemas. These rules
skip signed/thought parts and fenced code, quoted and example regions. Matching inline
code spans remain eligible for rewriting. The
`codemode` scan is limited to the first 20,000 prompt characters and uses a
separate 20,000-character budget for tool descriptions. Count-token requests do
not run these generation-only rewrites.

An Anthropic upstream 400 narrowly classified as a thought-signature rejection
propagates without replay, scope-wide cache invalidation, account penalty or
rotation. Proven wire encoding and exact scoped missing-signature lookup remain.
The gateway does not convert thinking to visible text, guess tool outcomes or
append regeneration directives to repair that rejection. See the
[client upgrade instructions](../../upgrade-guides/next/retain-tool-call-history.md).

## Explicit Quota Resets and Flash Routes

An HTTP 429 classified as a transient rate limit, with generic `RESOURCE_EXHAUSTED`
content and no parsed retry hint, uses account-wide cooldown escalation of 5, 15,
then 30 seconds. Subsequent failures remain at 30 seconds. The history expires one
hour after the last qualifying failure and resets after an upstream model success
or an explicit tracker reset. Expiring an individual cooldown does not reset the
history. The actual lock stays scoped to the affected model; another model can
remain available even though its next qualifying failure shares the account's step.

Explicit retry hints take precedence and do not advance this staircase. Other
rate-limit, capacity, server and durable quota classifications retain their own
policies. A success resets this account-wide history without clearing another
model's lock. The shared tracker serves ordinary and image-account penalty paths;
this escalation does not change request attempt budgets, grace retry eligibility,
image permits or the existing stream commit point.

An HTTP 429 with an explicit `QUOTA_EXHAUSTED` marker and a reset hint longer than five
minutes retains that deadline for the account and actual upstream model. An exhausted model's exact
quota reset timestamp also retains its full duration. Generic `RESOURCE_EXHAUSTED` responses,
capacity errors and inferred retry backoff keep the five-minute transient cooldown cap.
A later transient error cannot replace active explicit quota evidence. The tracker keeps
the quota deadline and the current temporary wait separately, using the longer active wait
for selection. When the quota deadline expires, a longer temporary wait can remain without
claiming that hard quota is still exhausted. Quota refresh does not clear explicit long locks
before their deadline; a successful request for the same model releases both constraints.
Success resets account-wide resource history and the corresponding temporary failure history,
while other model locks and explicit forbidden cooldowns remain independent.

Account quota reconciliation and tracker penalties use one error-evidence classifier.
Recognized structured reasons take precedence over incidental text. Explicit weekly quota
and exhausted/insufficient credits can request quota reconciliation; they do not by themselves
qualify an inferred wait for an uncapped deadline. Only a parsed positive retry hint suppresses
that reconciliation. An invalid `Retry-After` header falls through to valid body hints or normal
quota reconciliation. Expired official reset timestamps do not create new cooldowns.

The existing model-availability record stores compact quota evidence so its 500-character
message bound cannot remove the reset marker. Account reload and process restart restore
qualified text and image quota deadlines from this record, including their final five minutes.
Later temporary limit observations retain that original qualifying record; qualification uses
its original observation time rather than the remaining duration. No durable format changes are
required. Before selecting an account, both its requested model and resolved upstream route
are checked for cooldowns. Public presets cannot bypass the physical model's quota lock.
An ordinary generation request that cannot obtain an initial lease returns HTTP 429 when
every candidate for its route is blocked by a recorded upstream HTTP 429 cooldown. The
`Retry-After` header reports the shortest remaining cooldown across those candidates,
rounded up to whole seconds. The gateway makes no upstream generation attempt for that
request. Other initial lease failures return HTTP 503 and can carry a model wait in
`Retry-After` when one is known.
The internal transport stops endpoint failover on an explicit long quota failure,
including a streamed error body when traffic recording is disabled. Short transient errors
retain endpoint failover and the existing bounded account rotation and grace retry policy.

Account selection accepts advertised `gemini-3.7-flash-tiered` and registered Gemini 3.6
physical routes. Automatic Flash routes use `thinkingBudget: -1`, `includeThoughts: true` and
`maxOutputTokens: 65536` in Gateway mode when no explicit output limit overrides it; fixed
low and medium routes retain their registered budgets. These parameters pass through final
account-cap and output planning. An unregistered generation is not
accepted as a fallback. Selecting an older model does not silently upgrade its generation;
provider retirement notices remain visible to clients.

## Thinking control and output planning

For Gemini 4 models with an account-declared level channel, the physical
`-xhigh` and `-minimal` tiers send the integer `100` and the string `MINIMAL`
respectively. A disabled channel omits the thinking configuration. Budget
channels retain numeric token budgets.

Gateway control uses registered model recipes and configured family budgets. Flash low and
medium nonpositive settings resolve to 1,000 and 4,000 tokens. These defaults do not apply
to an explicit Client budget.

The final planner reads Gateway budgets after account binding for OpenAI Chat, Responses,
Anthropic Messages and Gemini generation. The Claude Default field applies to Claude routes
without a selected tier. A saved positive budget overrides the corresponding default. An
explicit `-1` remains adaptive where the route supports it. Legacy Gateway zero values stay
readable and fall back to the route's default until the user corrects them in Settings.
Settings saves the control source and edited values together and validates newly saved
Gateway budgets as `-1` or positive integers.

If the selected account declares a thinking transport, the planner sends either a numeric
budget or an uppercase level according to that declaration. A level-only route rejects a
fixed numeric request and uses the declared level for adaptive requests without a level
selection. The planner omits the thinking block on routes that declare thinking unsupported.
Output limits apply to both transports. Discovery fields that are absent preserve the route's
existing compatibility rules.

Client control preserves disabled, adaptive and fixed budgets through model selection and
account rebinding. Budget 0 and recognized disabled effort values disable thinking. Budget
-1 remains adaptive; a positive numeric budget takes precedence over an enabled effort level.
OpenAI Chat and Responses reasoning controls, Anthropic Messages controls and native Gemini
controls reach the final planner without being replaced by a registered recipe. Account output
and thinking limits still apply. The existing Opus 4.6 output and thinking ceilings remain;
its required-thinking route rejects an explicit disable request.

For a positive budget B and explicit output M, B >= 6M reduces the budget to max(0, M - 1024).
Otherwise, an output limit that cannot hold B expands to B + 1024. Without an output limit,
text uses 1,024 output tokens above the budget and image generation uses 2,048. An explicit
image output limit uses 1,024. The final output never exceeds the account/model cap, and
cap-constrained fixed budgets leave 1,024 output tokens where possible, or one/zero tokens
of thinking at very small caps. The planner retains adjustment reasons for these changes.

## Claude Agent SDK Client Identity

Claude request mapping applies the [system text normalization rules](#system-prompt-normalization)
to each system text block. Each matching standalone identity is normalized independently of the
other blocks, so adjacent instructions retain their order and content.

## Cowork Coordination State

Automatic compaction defers when the latest user message contains a structured
`tool_result`, including mixed text and tool results. The next ordinary turn
is evaluated against the configured threshold.

The internal compaction coordinator is separate from ordinary generation. It rejects
unknown sources and owns bounded active operations, adoption confirmations and
continuation protections. Provider summary success and a changed adopted-history
fingerprint must precede completion. Completed operations receive up to 300 seconds
to activate protection; an exact tenant/session/generation/operation/adopted-root proof
activates a 30-second sliding window. Expiry cannot revive an operation.

New operations and scoped invalidation revoke prior confirmation and protection.
Active operations reserve protection capacity; a full store refuses new coordination
instead of clearing another session. Snapshot counts expose all three stores.

Anthropic Messages connects the coordinator after restored semantic-input preparation
and before explicit cache replacement. Admission requires an explicitly selected digest
of the current proxy API key and a stable session hint. The scope includes every
client sharing that key. A legacy user ID alone cannot establish the required session.

Local compaction triggers terminate before account retry or penalty. The client requests
its summary through the existing provider path. The manual command also accepts the exact
`/compact.` form. A recognized summary instruction in a system text block can attach to
an active operation in the same session after the original history prefix matches.
For manual and automatic compaction, Cowork may append its summary instruction to an earlier user
message and retain the recent messages. The gateway matches that shortened prefix
against the triggered history, allowing cache annotations and a single trailing line
break on the text next to the appended instruction. Partial-summary matching tracks
up to 256 message fingerprints per operation. Confirmation also requires the exact
retained sequence immediately after the provider summary in the continuation.
Complete leading `<system-reminder>` blocks may precede the continuation envelope
inside the same user message. Other leading prose cannot establish adoption.
Successful provider completion and exact adoption of that summary in the first five
messages establish continuation protection. Manual completion returns a local zero-usage
acknowledgement labeled `X-AGM-Response-Source: local_compaction_acknowledgement` in JSON
and SSE. For partial summaries, the acknowledgement answers the repeated manual command,
including the command sent after complete reminder blocks. An ordinary follow-up proceeds
through generation after adoption. The client owns summary generation and history replacement.
Automatic adoption resumes the pending generation and activates continuation protection.

## Tool Result Association

Claude-to-Gemini conversion tracks pending tool calls in history order. A tool result
consumes exactly one preceding call with its ID. Distinct IDs preserve parallel calls
with the same name and out-of-order results. Once consumed, an ID may be reused in a
later round without changing earlier responses. Generation-history admission separately
decides whether an unfinished exchange is a valid input; association alone does not authorize it.

An orphan or repeated result, a duplicate pending ID, or a tool block on the wrong
message role returns HTTP 400 with a position-only `invalid_request_error`. The gateway
does not invent a function name from an unmatched ID. Anthropic Messages rejects before
account selection; count-tokens rejects during conversion before leasing. OpenAI Chat
validates before account selection, and its mapper repeats the guard for direct conversion
callers. Responses preprocessing resolves each call's name at
its own history position, so a later reused ID cannot rename earlier calls or results.
A later incomplete custom call no longer suppresses an earlier completed round sharing
the ID. A complete leading call/result exchange is retained even without an earlier user
message. Function and custom outputs with no pending call fail rather than being dropped.
Responses session merging retains completed ID reuse and rejects duplicate pending calls
instead of deleting one. Result-only continuations repair calls against the complete parent
history; the retained child delta does not duplicate a call already owned by that parent.
Cached-call recovery considers only preceding history. It restores one unique cached
candidate; conflicting candidates fail with a position-only error instead of choosing by
array order or socket completion order. The socket retains a collision marker, and durable
cache arrays retain at most two distinct witnesses per call ID. Complete history remains
authoritative when present. Exact item-ID replays keep their first position; conflicting
item-ID payloads fail. Semantic replay comparison includes tool parameters and outputs,
and a repeated anonymous tool result alone is not a replay anchor.

Native Gemini binds each pending ID to its declared function name. A `functionResponse`
with the exact placeholder `unknown` inherits a known nonempty name only when its
explicit ID matches a preceding pending call. A missing ID does not authorize name
recovery. Other names must match, including when inheriting the sole pending call's
ID. Conflicts return HTTP 400 with `conflicting-result-name` and the part position
before account selection or generation. This check preserves complete result payloads,
deterministic IDs and sequential reuse after consumption; it does not execute or retry tools.

Responses fills missing tool-call IDs from a stable digest of complete preceding history,
normalized name and canonical arguments. Identical parallel calls still receive distinct
IDs because each call advances that digest. Supplied IDs remain unchanged. The generated
value is retained in the input delta before historical media is sanitized, so file restart
and result-only continuation keep the same association. A result without an ID is accepted
only when exactly one preceding call remains pending; otherwise it fails explicitly.
Fully identified histories bypass this hashing. The existing optional `call_id` field
and durable record format are retained; this does not reconstruct evidence removed by
compaction.

OpenAI Chat and native Gemini also generate IDs only for calls that arrive without one.
The digest includes preceding history, the normalized tool name, canonical arguments and
the call's position, so identical parallel calls stay distinct and a complete replay stays
stable. Supplied IDs remain unchanged, and the caller's request object is not mutated.
A result without an ID binds only when exactly one preceding call is pending; orphan,
duplicate-pending or ambiguous histories return HTTP 400 without guessing from the tool
name. OpenAI Chat checks this before account selection. Native Gemini checks both unary
and streaming generation before account selection. Fully identified histories do not hash
message or media content. Neither adapter retries, penalizes an account or dispatches an
upstream request for an invalid association.
See the [upgrade instructions](../../upgrade-guides/next/retain-tool-call-history.md).

Gemini-to-Claude, Gemini-to-Chat, and Gemini-to-Responses response adapters also preserve
upstream call IDs and deterministically fill missing ones. The ID includes a lazy digest of
the complete effective prompt history, model and tool declarations, followed by the call's
response position, name and canonical arguments. Stream flags and generated response IDs
do not participate in that digest.
Unary and streaming mappings use the same request-scoped identity, including synthetic
streams after unary generation. Identical parallel calls remain distinct; changing request
history or call data changes the ID. The request is hashed only when the first missing ID
needs generation, so complete upstream IDs avoid hashing message and media content. The
request copy is not rewritten. Adapters used directly without a service-provided request
scope use their available model/session or response context and therefore cannot provide
the service path's complete-history guarantee.

## Missing Thought Signatures on Tool Calls

Anthropic assistant messages with an explicit nonempty thinking or tool-use signature
preserve their text blocks exactly during request mapping. Whitespace-only blocks, the
literal `(no content)` and inline-image Markdown remain text; signed text does not undergo
trimming, placeholder removal or Markdown-to-image restoration. Media admission applies
the same distinction before mapping. Explicit image/document/audio/video blocks still pass
through media validation, and unsigned message normalization retains its existing behavior.
Signature presence is a preservation rule, not proof that the provider accepts that signature.

Thought Store recovery requires unique evidence inside the compatible model/session scope.
Explicit signatures take priority over unsigned history; unsigned matches use a unique
fingerprint or tool-ID candidate. Consumed candidates do not make an ambiguous ID unique.
Exact visible text is eligible only for a unique text record; prefixes and final-turn
category guesses are not recovery evidence. Multiple unsigned history turns claiming one
record remain unchanged. Hot capture, historical ingestion and SQLite save preserve
ambiguous records separately instead of overwriting the latest signed turn.

Thought Store schema 3 retains schema 2's per-part format: each thinking part's exact text range and signature,
and each function call's name, canonical argument digest, optional ID and signature.
Restoration requires a unique matching source and destination call; identical parallel
calls without distinct IDs remain unsigned. Independent signatures, including short
opaque values, are never ranked by length or copied from reasoning onto tools.
Empty reasoning parts and trailing whitespace retain their separate ranges. Supplied
meaningful signed text is not expanded by a cache hit. Hot capture, worker persistence,
history ingestion and cold hydration share this contract. Signature metadata consumes
the existing session, queue, memory and content-transfer budgets.

Schema 0/1 Thought Store tables are replaced transactionally on first open, without
import, automatic backup or old-format fallback, as explicitly approved. Unknown future
versions and databases containing unowned tables/views/triggers are refused. See the
[replacement and downgrade guide](../../upgrade-guides/next/replace-thought-store-history.md).

The in-memory tool-signature index also separates compatible physical-model families.
Different opaque values or different tool names captured under the same scoped call ID
invalidate automatic recovery until scope clearing, expiry or eviction. Signature length
and message count do not prove that values are fragments of one response. Recognized
raw/wrapped equivalents retain the first received bytes. A conflicting session/message
slot is a miss; generic lookup does not fall back from an ambiguous latest slot to an
older signature. Session/message slots are isolated by compatible model family, and
rewind only clears future slots for that model scope. Explicit request-local values remain
authoritative.

The Anthropic streaming mapper attaches signature-only parts to an already open thought
block, emits one correctly closed carrier and commits that block's latest complete value
when the block closes. It does not choose opaque values by length. A parse failure closes
the current thought block without committing its pending signature. Whole-response
commit and cleanup after transport failure remain governed by the stream termination policy.

Missing tool-call signatures remain absent after exact scoped recovery. Claude request mapping does not invent a compatibility sentinel. Native Gemini mapping only completes the camel-case and snake-case aliases from a value the caller actually supplied, and does not generate a sentinel for Flash or pro-agent routes. The exact text `skip_thought_signature_validator` and its canonical Base64 representation are both treated as placeholders. Both follow the existing Gemini-only model check and are excluded from signature cache and Thought Store recovery. A saved placeholder is read as an absent signature while its thought and tool metadata remain available. If the provider requires a genuine signature and scoped recovery misses, the request follows the normal failure path.

Native Gemini generation rejects conflicting signature aliases before account selection. The service checks recognized Claude and Gemini signature formats against the routed target model. The check rejects known cross-family values, explicit placeholders on Claude targets, and recognized signatures for an unregistered target. The internal client repeats the check with the model actually sent upstream, including direct generation and warmup entry points. An explicit placeholder remains pass-through input for Gemini targets but is not treated as a real signature. Unknown opaque values are retained without inferring their family. These structural checks do not establish provider acceptance.

Native Gemini generation can continue an explicitly selected Claude model after a successful Gemini response in the same authenticated session. Evidence is scoped to the credential, explicit session hint and first-user anchor. The gateway keeps up to 1,024 recent session observations in memory for ten minutes. For a proven switch, it removes recognized Gemini signatures and placeholders from model history and omits the private thought-only parts that carry them. It also omits unsigned private thought-only parts in the same model turn as a recognized Gemini signature. Visible text, tool calls and tool results remain in the request. The history supplied by the client remains intact. Requests without matching evidence follow the existing signature checks.

Every in-memory thought signature produced by a real upstream response carries its normalized physical model and, when the model registry can establish one, its canonical family. A supplied family hint is trusted only when its associated physical model is the model actually sent upstream; mapper rewrites such as the web-search fallback discard a stale pre-mapper family and resolve from the final physical model. Cache reads require the target effective model: known families may reuse signatures only inside the same canonical family, while unregistered models require an exact normalized physical-model match. Entries without provenance are cache misses. OpenAI-compatible responses record the effective upstream model rather than the client-visible response model.

The Anthropic compatibility owner handles one narrowly classified upstream HTTP 400 per account attempt. Recognition prefers explicit structured signature details, then the upstream message, then parsed error JSON, with a final exact `Invalid thought signature` text fallback. Generic invalid-signature, deserialization, thinking-block and `INVALID_ARGUMENT` errors remain on the ordinary error path; the provider-neutral retry classifier is unchanged.

Recovery clears only the current session signature scope (or only the legacy unsessioned scope), clones the original account-specific Claude request, converts non-empty historical thinking blocks to text, removes empty and redacted thinking blocks, retains explicit tool-use signatures, and appends the fixed recovery prompt only to a final user message. A broken trailing tool-result loop receives the required assistant/user closure pair; an interrupted tool call receives the assistant closure immediately after the tool-use turn. Already closed loops receive no synthetic turns.

The repaired request is mapped through the normal mapper pipeline in recovery mode, which performs no signature-cache reads and does not generate a sentinel. It is retried immediately once with the same account, token and effective physical model, without delay, penalty or account rotation. A second classified signature 400 is propagated without a third attempt. Streaming recovery applies only while establishing the upstream stream; once a stream has been returned and response events can be emitted, later stream errors are never replayed.

## Anthropic Empty Response Recovery

An Anthropic non-stream response always contains at least one content block. If the upstream response and its stream-aggregation fallback contain no text, thinking, tool use, image-derived text, grounding output or signature, the response mapper returns one text block containing `.` while preserving the normal stop reason and usage.

The streaming path applies the same compatibility rule only at normal stream termination. When no meaningful thinking or content was emitted, it reuses an existing `message_start` or creates one with the normal message-ID generator and model `gemini-auto`, then emits `content_block_start` with `text: "."`, `content_block_stop`, an `end_turn` `message_delta` with one input and one output token, and `message_stop`. The recovery block has no `text_delta`. Upstream stream errors remain errors, empty native Gemini streams remain errors, and an empty thought without a signature does not suppress this fallback.

## Anthropic Tool-Call Leakage Recovery

The Anthropic adapter recovers an upstream text block shaped exactly as `call:default_api:<tool>{...}` only when `<tool>` matches a tool registered on the current request, case-insensitively. The emitted `tool_use` uses the request's canonical spelling. Missing arguments become `{}`. Unary responses require a strict JSON object; streaming first accepts strict JSON and then retries after quoting bare object keys, following the protocol-specific parser contract.

Recovery is fail-closed. It is disabled when the request has no tools, the text contains surrounding prose, the name is not on the request whitelist, arguments are not an object, or the stream has already emitted an ordinary text delta or a structured tool call. A rejected candidate remains ordinary text. Successful streaming recovery is routed through the existing function-call event path so block order, argument deltas, IDs and the final `tool_use` stop reason stay consistent with native upstream calls.

Every Anthropic streaming `message_start.message` includes `usage`. Upstream values take precedence, an explicit caller fallback is next, and otherwise the event contains exactly zero input and output tokens. Final `message_delta` usage remains unchanged.

## OpenAI Chat Video Inputs

An OpenAI Chat Completions content block shaped as `{"type":"video_url","video_url":{"url":"..."}}` follows the gateway's compatibility source order. A `data:` URL becomes Gemini `inlineData`; an HTTP(S) URL becomes `fileData`; an existing local path or `file://` URL is read and Base64-encoded into `inlineData`; every other non-empty string is treated as raw Base64. `mime_type`, `mimeType`, and `format` are equivalent MIME hints. Known video extensions normalize to the corresponding Gemini MIME type and unknown extensions fall back to `video/mp4`. Payloads estimated above 20 MiB are warned about but remain eligible to preserve the documented compatibility behavior.

Local path and `file://` reads occur only while `proxy.experimental.allow_local_video_paths` is enabled. The setting defaults to false, persists in the normal application configuration and is observed by a running gateway without restart. Disabled mode performs no filesystem probe or read: explicit local path forms are dropped from an ordinary message and become `[video]` inside a tool result, while ambiguous non-URL strings retain the raw-Base64 fallback. If dropping the local source would otherwise erase a user turn, the Gemini request preserves that turn with one whitespace text part so user/model role rotation remains valid. Data URLs, HTTP(S) URLs and raw Base64 do not depend on this setting.

## OpenAI Model Listing Metadata

`GET /v1/responses/models` and `GET /responses/models` return the same model catalog as
`GET /v1/models`, with the same model permissions and response fields. The unversioned
list and detail paths accept a single nonempty `?key=` as a gateway credential. A credential in
`Authorization: Bearer …`, `x-api-key` or `x-goog-api-key` takes precedence. Duplicate
`key` parameters without a header credential return HTTP 400.

`GET /v1/models` and `GET /v1/models/{id}` publish the standard OpenAI identity fields and add
the request budget an OpenAI-compatible client needs to size a conversation:

- `context_length` is the model's input window. `src/modules/proxy-gateway/antigravity/model-specs.ts`
  owns the registered value; an id the catalog does not contain falls back to its family width
  (Gemini 1,048,576, Claude 200,000) and then to 128,000.
- `max_completion_tokens` is the output cap the gateway enforces for the model, read from the
  same catalog and defaulting to 65,535.

A user alias advertises the limits of the model it routes to rather than the alias name, so a
client budget derived from the listing matches the upstream call. Both routes use one entry
builder, so `GET /v1/models/{id}` returns exactly the object the list published.

## Responses Requests and Durable History

`POST /responses` is an HTTP alias for `POST /v1/responses`, with the same
authentication, JSON body limit, request preparation, streaming events and errors.
It is classified as Responses traffic in the audit view. Stored-response retrieval
and deletion, and WebSocket upgrades, use their existing `/v1/responses` paths.

`POST /responses/compact` also delegates to the Responses creation handler. It accepts the
same body, credentials, model limits, and history options. The gateway forwards generation
to the selected model and returns ordinary `object: "response"` JSON or Responses SSE,
depending on `stream`.

`DELETE /v1/responses/{id}` returns HTTP 200 with `id`, `object: "response.deleted"`, and
`deleted: true` when the caller's retained response is deleted. See the
[upgrade guide](../../upgrade-guides/next/responses-delete-object.md) for clients that
match the former `object` value.

The `response.completed` event includes `response.completed_at`, the gateway's completion
time as an integer number of seconds since the Unix epoch.

HTTP creation paths require `model` unless an owned `previous_response_id` supplies it.
A new request without a model returns HTTP 400 and names the missing field in plain text.
A string `input` is one user message, and an input item array can contain multiple
messages or other supported items. See the
[upgrade guide](../../upgrade-guides/next/responses-required-model.md) for clients that used the
implicit model.

HTTP `n` and `stop` map to Google `generationConfig.candidateCount` and `stopSequences`.
The same stop-sequence exception applies to Claude Opus 4.6 Thinking as in
[Chat Completions](#openai-chat-completions-generation-controls). When the upstream accepts
multiple candidates, Responses publishes the primary candidate and reports upstream request usage.
The top-level effort fields resolve in the order `reasoning_effort`, `reasoningEffort`,
`thinkingLevel`, and `thinking_level`, followed by `reasoning.effort`.

The `GET /v1/responses` WebSocket upgrade accepts a single non-empty `?key=` when the standard
headers supply no credential. Header credentials take precedence. A repeated `key` without
a header credential returns HTTP 400 before upgrade. The gateway removes the URL key before
handing the request to session and audit processing.

WebSocket generation accepts the same `n`, `stop`, and top-level effort aliases as HTTP
creation. Scoped Gateway Tokens reserve output tokens for each requested candidate.

WebSocket `response.create` can start a new connection with an owned
`previous_response_id` and inherit the retained model, instructions and tools.
Completion is delivered after the shared history writer finishes; explicit
`store: false` keeps that response transient. Later appends on the connection
retain the restored transcript. Foreign or expired cursors fail before dispatch.
Each executing message is captured as an independent `WS` audit request with its
upstream attempts and redacted event stream. Failed terminal events, deadlines
and client disconnects retain their failure outcomes.

WebSocket streaming uses the shared generation timeout policy above, including account
selection and request preparation in each message's absolute budget.

Chat Completions also accepts a Responses request body when `messages` is absent and
`input`, `instructions` or `previous_response_id` is present. This compatibility entry
validates a string or item-array input and reuses Responses preparation for instructions,
roles, tool IDs, media and owned previous history. Malformed input returns 400. Missing or
foreign previous response IDs return 404 before account execution. A supplied `messages`
field selects the regular Chat path.

The compatibility entry returns Chat completion objects or Chat SSE chunks, including
`stream_options.include_usage`. Explicit `store: true` uses the Chat completion GET store.
Streamed Chat storage retains its existing 400. A compatibility call can read a retained
Responses parent but creates its new stored answer only through the Chat storage rule.
The returned Chat ID belongs to the Chat surface and cannot address a new Responses node.

Responses history folds plain assistant messages with `phase: commentary` into the preceding tool
call turn when they sit immediately before an output for a pending call. This keeps the call and
output adjacent for Claude and Gemini targets. The text stays in the projected history and each
output retains its original call association. Other assistant messages and media keep their
ordinary message path.

Role-bearing messages with a missing or non-string `type` use the message path. Explicit empty-string and unknown string types are ignored as whole input items. Non-string roles default to `user`. String roles are retained through input parsing; the shared downstream conversion treats `system` and `developer` as instructions, keeps `assistant` and tool semantics, and degrades every other string role to `user` instead of forwarding an unknown Gemini role. Array content and a single typed object collect every string `text`, including empty strings, join them with newlines, and then append validated image or supported audio blocks. Both `input_image` and `image_url` accept a URL string or a validated URL object. URLs must be non-empty strings, `detail` must be `auto`, `low` or `high`, and other JSON extensions are retained. Supporting the object form for `input_image` is an intentional compatibility extension beyond upstream. Malformed image blocks are ignored rather than forwarded unchecked. `audio_url` accepts a URL object with optional `mime_type`, `mimeType`, or `format`: data URLs become Gemini `inlineData`, HTTP(S) URLs become `fileData`, and an unreadable tool-result source becomes the protocol-compatible `[audio]` text fallback. An untyped JSON object contributes no text; the enclosing message remains available to the existing cleanup rules. Top-level input objects and primitive content retain their existing conversion behavior.

Function and custom-tool outputs unwrap an enclosing `content` field, accept an array or one typed object, keep text and supported image/audio media together, and retain the prior JSON-string fallback only when no supported part was recognized. Each tool result keeps its extracted text, including repeated failures, and its supported media. Downstream mapping emits Gemini `functionResponse` first and then media `inlineData`. On Gemini routes, wire normalization sends the result as a model turn and its media at the start of the immediately following user turn. Claude routes keep both parts in the user turn. A pure-media result keeps an empty function result.

Raw history and input parsing share their type resolver. Native `reasoning` output items,
`msg_thought_` IDs and the reserved thinking prefix identify transcript-only items.
`phase: commentary` alone does not discard genuine assistant content. Filtering precedes
compaction, merging, call repair and deduplication. Leading tool exchanges follow the
[association rules](#tool-result-association). Input conversion preserves terminal assistant
roles and leaves an empty history empty; [generation admission](#generation-history-admission)
owns prefill and invalid histories.

Valid historical media remains available by default. The optional image send window
operates on a restored request copy and does not erase retained originals. File-backed
sessions keep private media references, including exact image-bearing tool text, instead
of copying inline payloads into session JSON. Argument values and unrelated metadata
are not media slots. See [media admission, windows and durable recovery](inline-media-and-thought-history.md)
for budgets, reference versions, missing-content errors and downgrade limits.

The remaining ignore rules apply to new input and recovered history during request conversion without rewriting old GET payloads. An empty-type assistant item does not trigger WebSocket transcript replacement. File-reference resolution still precedes input conversion, so unresolved attachment references retain their existing errors even inside an otherwise ignored item or object content.

Non-stream responses emit nonblank reasoning as `reasoning` items with `summary_text`, followed by visible text/refusal and tools. Streaming emits the same native reasoning item shape, with the lifecycle `response.reasoning_summary_part.added` → `response.reasoning_summary_text.delta` → `response.reasoning_summary_text.done` → `response.reasoning_summary_part.done` → `response.output_item.done`. It closes reasoning before visible text or a tool item and never emits `output_text` or `content_part` events for reasoning. Ordinary message and tool lifecycles are unchanged, while native reasoning remains in the completed response but is excluded from continuation replay. Non-stream ordinary message items have no `phase`; streaming ordinary messages retain their existing `commentary` or `final_answer` phase. Zero cached/reasoning token detail fields are normalized only at the non-stream response boundary.

The production non-stream path selects the first Gemini candidate, concatenates its text blocks without a separator, and constructs one internal Chat Completions choice with string-or-null content and a usage object. Missing upstream usage becomes zero before the final Responses conversion. The non-stream stream-aggregation fallback uses the same normalization. The final Responses mapper is not a general-purpose converter for arbitrary external Chat Completions responses or multiple choices.

When image content is present, the Responses-to-chat conversion omits a text block only when the newline-joined text is exactly empty. It does not trim the joined text: spaces and newlines remain explicit text content. This matches the upstream parser's empty-text boundary without broadening normalization.

Response IDs, function/custom tool IDs, namespaces and call IDs are preserved. Old stored response payloads are replayed unchanged by GET. Exact and semantic full-history replays, shared item IDs, and semantic tail matches select only the new suffix; if an unmatched client history is at least as long as the stored history, the client history is authoritative instead of being appended again. Semantic matching ignores volatile IDs but requires equal role, type and content, using text only when content is absent.

Responses account routing and signature provenance are separate. A nonblank request `session_id` overrides the stored lineage routing identity; otherwise continuations inherit it, fall back to `previous_response_id`, and roots use the new response ID. Account leasing uses only that routing identity. Tool signatures are still read from the parent response ID and written under the new response ID. The routing identity is stored on each retained node; legacy records without it use their addressed response ID.

Only explicit `store: false` disables storage. The request may reconstruct and use a valid parent's history, instructions, model, tools and cached calls for the current upstream call, but the returned response creates no retrievable payload or continuation node. A later GET or `previous_response_id` using that transient response ID returns 404. Omitted and true storage retain the completed turn. The durable record format remains version 1 with the existing one-hour TTL, 500-session limit, missing-ID errors and deletion semantics. Recovery requires an entry retained within those limits and a completed disk flush; this is not a guarantee for interrupted writes or incomplete streams.

The traffic-audit and Thought Store switches are application-level persistence controls and are
independent of the OpenAI `store` field. A Responses request with `store: false` still participates
in traffic auditing and, when it provides a stable session identifier, thought restoration. The
same hashed credential plus sanitized client session identifier selects a Thought Store session
across OpenAI Chat/Responses, Anthropic Messages and Gemini generate/stream entry points. Requests
without a stable identifier receive a per-request key and never restore another request's thought.

Historical model turns are ingested against the entire stored session, not only its last record.
Repeated client history does not append duplicate unambiguously matched turns; stronger
reasoning or additional owned signatures can enrich a matching record. Restoration uses
the unique model/session and part-ownership evidence described above, with no final-turn
category fallback. Complete signed text is left unchanged, and text/tool turns do not cross-match.

Successful OpenAI Chat, Responses and Completions requests and native Gemini generate requests
include `X-Session-Id`, `X-Antigravity-Session-Id` and `X-Timing-Version: 2`. Measured
stages use `X-Timing-Clean-Ms`, `X-Timing-Norm-Ms`, `X-Timing-Thinking-Ms` and
`X-Timing-Ttft-Ms`; unmeasured stages are absent, while measured zero is retained. The
session headers identify the client-visible routing session, not the hashed Thought Store key.
Streaming responses emit these headers when the first output is ready so TTFT is measured from
the upstream start to its first response byte. Timing is diagnostic and does not gate the model
response.

## System Instruction Role Normalization

Every existing internal Gemini `systemInstruction` reaches the upstream wire with `role: "user"`. Normalization runs after each OpenAI Chat, Responses, Anthropic, or native Gemini mapper has constructed its internal request, so only the role changes; instruction parts, tool configuration, safety settings, generation configuration, contents, and model routing are preserved. A request with no system instruction remains without one. Count-token paths continue omitting system instructions. Protocol and image paths that already remove an instruction keep doing so; native Gemini image requests that already carry a system instruction retain it and apply the same `role: "user"` normalization. Explicit context caching therefore observes the same normalized request shape as direct generation.

## Tool Configuration and Explicit Context Caching

OpenAI function tools produce both camelCase and snake_case configurations. Anthropic mapped tools produce both aliases and retain explicit tool-choice modes. Native Gemini requests containing `tools`, including an empty array, preserve each valid supplied configuration and add its invocation-reporting flag. A missing configuration receives `VALIDATED`; an existing empty object receives only the flag. Without tools, supplied configurations remain unchanged. Malformed configuration aliases or a non-array `tools` value return a client error before account selection; they are not forwarded unchanged to the provider.

Mapped function declarations exclude automatic Google Search injection. Native Gemini declarations are not globally filtered by that mapping rule.

Equivalent, known tool configurations use the existing canonical cachedContents request. Conflicting aliases, snake-only configurations and unrepresented extensions bypass explicit caching. Cache identity covers the represented mode, allowed names, flag values and field presence. A cache-backed generation request omits tools, both configuration aliases and system instructions. Cache creation failure or cache rejection restores the full original generation body.

## Verification

The upgrade fixture in `src/tests/fixtures/responses-format-v1` was written before the format change. The unit suites cover protocol normalization, old-session recovery, controller errors and actual HTTP serialization against a synthetic loopback upstream. These are regression evidence, not live-provider evidence. See [testing.md](../../testing.md) for validation scope and the [decision record](../../../.agents/notes/implemented/bug-fix/2026-08-30-responses-history-compatibility.md) for deliberate compatibility boundaries.

## Google subscription evidence

Plus is distinct from Pro. Standard and GCP PAYGO report as enterprise. The gateway checks the original PAYGO identity or GCP terms with a concrete project when adding GOOGLE_ONE_AI to generation requests. Only the project saved for the selected account can qualify through GCP terms. Placeholder and gateway fallback projects do not qualify. Project-less retries recompute eligibility. Existing agent requests keep their tool quota route. A structured INSUFFICIENT_G1_CREDITS_BALANCE reason follows quota exhaustion handling.

For a Google 403 with multiple structured reasons, an explicit account suspension or organization restriction takes precedence over a network policy denial. A network policy denial alone leaves the account in rotation.

## Text generation limits

OpenAI, Anthropic and Gemini generation share limits per upstream account in one gateway process. Image scheduling and token counting are independent. Under `proxy.text_scheduler`, each optional nonnegative integer defaults to zero.

| Setting                   | Environment override               | Effect                                                 |
| ------------------------- | ---------------------------------- | ------------------------------------------------------ |
| `per_account_concurrency` | `ABV_TEXT_PER_ACCOUNT_CONCURRENCY` | Active generations, including open streams             |
| `per_account_rpm`         | `ABV_TEXT_PER_ACCOUNT_RPM`         | Generation attempts in the last 60 seconds             |
| `per_account_model_rpm`   | `ABV_TEXT_PER_ACCOUNT_MODEL_RPM`   | Same window per normalized quota model family          |
| `saturation_wait_seconds` | `ABV_TEXT_SATURATION_WAIT_SECONDS` | Maximum local wait when all eligible accounts are busy |

Zero disables each limit. A zero wait returns HTTP 429 immediately on saturation. A free account can serve an unbound request. Explicit targets and selected session bindings stay on their account. Unused reservations are returned before dispatch. Each outbound content attempt, including endpoint failover and compatibility retries, consumes one rate slot. A dispatched generation keeps its rate charge after cancellation. Ending or cancelling the stream releases concurrency. Local saturation does not mark an upstream quota failure.

## Anthropic effort controls

Messages and structured token counting use the last nonblank
`output_config.effort` on a system message before considering the top-level
setting. Empty control messages are omitted from the conversation. User text
and user-supplied message fields cannot change the effort this way.

## Anthropic input limits

After upstream recovery, a provider 400 with both the actual input count and a
smaller positive maximum is reported as an Anthropic invalid request with
`prompt is too long` and both counts. Other provider errors retain their original
public message. The same rule applies to a terminal stream error.
