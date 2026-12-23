# Architecture

This document is the current architectural map for Antigravity Manager. Read it before changing process boundaries, IPC, persistence, routing, or the proxy gateway. Decision rationale belongs in [Agent Notes](../.agents/notes/README.md), not here.

## Error report attachments

The app-shell module owns optional diagnostic log attachments. Each runtime writes shareable
diagnostic messages to a separate rotating file and masks sensitive values before writing.
Electron main combines its shareable and mixed `app` logs. Standalone mode also reads a sanitized
`core` snapshot through the selected owner's private RPC. The renderer receives only the preview
and a temporary save capability. The main process holds that exact snapshot and owns the save
dialog and atomic export. No log upload
service or general filesystem API is exposed. See [the privacy and export policy](modules/app-shell/security.md#error-details-and-report-exports).

## Correlated account-operation diagnostics

Google login, cloud-account switching and local-snapshot switching create a UUID in the trusted coordinator before
dispatch. The selected owner records stages, classifies terminal failures and finalizes a
reporting receipt once. Feature services own the login/switch variants; shared observability
owns invocation-local correlation and SDK dispatch. Async log scopes end with their invocation
and do not supply credentials, provider bodies or arbitrary metadata to reporting.

The desktop public envelope preserves validated `loginCode`/`switchCode` and the safe diagnostic.
Standalone management and RPC carry the coordinator's identity; consumers reject mismatched
identities. Management response version is `2` and owner compatibility is `34`. The handshake
envelope format and diagnostic schema remain `1`. Compatibility `6` includes the required
independent Thought Store disk setting and coordinated management contracts.
An incompatible owner fails startup verification before
account mutations, with no local owner fallback.

Owner compatibility `34` adds optional model catalog IDs and the AI Credits usage minimum to
strict account views. See [account quota](modules/cloud-account/overview.md#account-pool-and-quota).

Owner compatibility `33` adds the ACP cloud switch target to account commands, owner events, diagnostics and history. Local snapshots and desktop launch targets stay unchanged.

Owner compatibility `32` requires the selected connection owner to enforce the local Antigravity
CLI account binding. A desktop using this contract cannot attach to an older owner that may apply
an unrestricted key. See the [connection setup](modules/proxy-gateway/agent-tools.md#antigravity-cli-gateway-configuration).

Owner compatibility `31` provides the coding-tool Chat addresses and related traffic client filters.
Desktop requires a compatible Core before writing a connection that uses those addresses.
It also supports the Factory Droid and Antigravity CLI connection profile entries.

Owner compatibility `30` projects account groups and tags in cloud account lists and lets the
selected owner update them. The binding uses the account's existing stable ID.

Owner compatibility `29` carries scoped account export, per-operation file import progress and
the selected-account policy for automatic client switching. Profile account files and paths
still stay with Electron main and the selected owner.

Owner compatibility `28` lets the Accounts page request recent switches from its selected
account owner. A status call without this option returns the existing process diagnostics.

Owner compatibility `27` accepts enablement-only account routing updates through the existing
routing operation. Batch proxy actions change gateway participation while preserving the priority
columns set by the account editor.

Owner compatibility `20` exposes the usage overview and exact upstream-attempt filters
through the selected audit owner. The audit Worker reads retained metadata in a bounded
range without changing the database format. See
[Traffic Monitor usage views](modules/proxy-gateway/diagnostic-retention.md#usage-views).

Owner compatibility `26` adds the optional per-call input projection for one exact saved
session. The selected audit Worker reads it from the same retained usage snapshot.
The database format stays unchanged. See [session inspection](modules/proxy-gateway/diagnostic-retention.md#usage-views).

Owner compatibility `25` adds a gateway user-token filter lookup to the selected owner's private
RPC. Its options contain only a stable ID, current name and masked suffix. The renderer submits a
SHA-256 digest for exact lookup. The lookup reads the existing token ledger without a schema change.
See [gateway user-token usage](modules/proxy-gateway/user-tokens.md#usage-and-retention).

Owner compatibility `19` adds optional Gemini and Claude account priority overrides to the selected
owner's account view and routing mutation. Two nullable account columns preserve the global
priority for older rows. A routing save publishes the stored account to the running gateway.

Owner compatibility `18` replaces the flat usage-trends model rows with bounded family and variant
rows. The selected audit Worker calculates family totals before limiting details. Existing audit
records retain their exact saved model IDs, and the audit database format is unchanged. See
[minute usage trends](modules/proxy-gateway/diagnostic-retention.md#minute-usage-trends).

Owner compatibility `10` retains audit archive-usage status and the derived
`capture_interrupted` read outcome. Audit Worker initialization carries the owning
process start boundary so replacing a Worker does not terminate current captures.
The v7 audit schema preserves existing rows and stored outcome vocabulary through an additive migration.

Owner compatibility `11` adds selected-owner HAR file export. Versioned per-attempt
timing is persisted independently of captured response headers. Existing schema-6
attempts migrate with unknown timing; the desktop and Core upgrade together. See
[traffic diagnostics](modules/proxy-gateway/traffic-diagnostics.md).

Owner compatibility `12` adds selected-owner reads, edits and provider discovery
for a Google account's Project ID. The selected process owns credential use and
stale-write protection. The desktop and standalone Core upgrade together. See the
[upgrade guide](upgrade-guides/next/desktop-core-project-id.md).

Owner compatibility `13` adds the Antigravity CLI sign-in file to the local account import source
enum. The selected owner reads and validates the file. Only the import preview and source status
cross the transport. See [local Antigravity CLI sign-in](modules/cloud-account/overview.md#local-antigravity-cli-sign-in).

Owner compatibility `14` adds optional model-alias publication to the shared service snapshot.
Generation and discovery use separate projections of the same configuration. The selected Core
owns pool-aware target selection; the renderer edits rules through the existing configuration
transport. Upgrade desktop and standalone Core together using the [same-release guide](upgrade-guides/next/desktop-core-project-id.md).

Owner compatibility `15` admits bounded manual OAuth input through the existing code field.
The selected session owner parses callback data and checks its state before single-use admission;
the renderer does not resolve the input or choose a new redirect. See
[OAuth enrollment](modules/cloud-account/security.md#oauth-enrollment-and-client-selection).

Owner compatibility `10` includes the process-owned local error window, its resolved
deployment budget and typed metadata/content operations. App/core use separate
Worker databases and bounded fixed allocations; the shared logger holds only an
optional sink. Gateway stop/start does not replace those owners. See
[local error diagnostics](modules/error-diagnostics/overview.md).

The same compatibility `10` snapshot includes an explicit image history strategy.
The selected configuration owner resolves a missing strategy to `count`; renderer
controls send partial window updates without changing image scheduler concurrency.
The protocol adapters apply the shared window to the send view, independently of
admission and durable originals. See [inline media](modules/proxy-gateway/inline-media-and-thought-history.md).

Owner compatibility `10` supports verified Google identity across account deletion and re-addition
for retained cycle usage. The account owner resolves a private credential-bound proof;
the audit Worker aggregates only matching physical-attempt identity. Accounts without
proof keep current-incarnation scope. Neither private identity digest enters public
results. Parent totals do not supply physical attempt usage. Older running app/core owners are refused before RPC. See the
[physical-attempt usage upgrade guide](upgrade-guides/next/physical-attempt-usage.md).

The renderer retains a text snapshot for details and explicit reporting. The CLI prints the
same safe reference on failure. Account persistence certainty is independent of presentation:
view/finalization failures after a completed write require checking the account list, and lost
remote outcomes remain uncertain. Reporting receipt semantics, privacy bounds and attachment
records are defined in [the security reference](security/diagnostics.md#correlated-operation-reports).

Google API HTTPS requests tunnel through HTTP(S) proxies with a per-request CONNECT agent.
Explicit account/configuration settings retain precedence over environment routing, which honors
NO_PROXY. The same abort signal covers the request and proxy handshake; the owner destroys
the agent after the buffered response or failure. Rejected responses contribute only closed
connection evidence to diagnostics. There is no automatic direct fallback or added retry.

Owner compatibility `10` also requires the selected-owner client configuration preview/apply/remove
contracts and manual gateway lifecycle results. Manual runtime effects and persistence are
reported separately; a save-only retry does not repeat a lifecycle operation. Older app/Core
owners are refused before these operations.

## Atomic file replacement

Shared asynchronous file persistence writes a sibling temporary file, synchronizes
and closes it, then atomically replaces the target. On Windows, replacement `EPERM`
is retried at most five times with 20/40/60/80 ms waits. Every retry uses the same
completed temporary file and destination; content is not rewritten and the target is
never deleted as a fallback. Other errors and POSIX replacement failures propagate
immediately. Exhaustion preserves the final failure and the existing temporary-file
cleanup contract. This bounded replacement recovery does not change synchronous
account-index transactions or caller-owned fail-open persistence policy.

## Gateway Schema admission

OpenAI Chat, effective Responses requests and Anthropic Messages prepare tool parameter schemas
before account selection and retry. Prepared request copies are reused by account and project
fallbacks. Structured-output schemas reject conversion failures; eligible tool child nodes use
a fixed string fallback while retaining the tool, sibling parameters and required relationship.
Native Gemini dialect conversion remains separate. Responses WebSocket validates effective
configuration before publishing prewarm events or replacing socket request state, and reuses
its prepared schemas during generation. See the [Schema reference](./modules/proxy-gateway/schema-conversion.md)
for supported references, bounds and error contracts.

The OpenAI and Anthropic request adapters supply protocol defaults to the shared
[Antigravity request builder](../src/modules/proxy-gateway/antigravity/AntigravityRequestBuilder.ts).
The builder takes typed generation input and the current attempt's project and model. It assembles
the Google request and restores provider signatures for the resolved target. Account rotation and
project fallback rebuild the request with their own attempt values and reuse prepared schemas.

The [Antigravity generation executor](../src/server/gateway/common/antigravity-generation-executor.ts)
receives the built request, the selected account's transport inputs, and the current request
budget. It coordinates unary-to-stream fallback, bounded aggregation, and thinking-only recovery.
The upstream client owns physical sends and endpoint failover. A request-scoped
[account execution](../src/server/gateway/common/generation-account-execution.ts) selects
eligible accounts, applies retry and cooldown policy, and shares recovery budgets across
attempts. It releases any image permit still held when iteration ends. The protocol services
choose their same-account fallbacks, lease completion points, and client response events.

Protocol adapters own [streaming usage placement and tool generation compatibility](modules/proxy-gateway/stream-tool-compatibility.md).
They preserve ordinary tool names and arguments; malformed generation retains valid output,
adds an explicit assistant explanation and records an upstream audit diagnostic without
turning the signal into a transport retry.

The Antigravity response decoders translate Google generation payloads before the client adapters
project unary results and stream events. Chat and Responses consume normalized stream parts and
token counts. Their adapters own event ordering, tool-call projection and terminal behavior.
Anthropic Messages projects the shared unary result into its own response and signature format.

Generation ingress owns one configured `generation_timeout` deadline through preparation,
physical sends, recovery and final consumption. The shared policy separates it from
non-generation `request_timeout` operations and owns initial-output, activity and transition
windows. Cancellation wrappers retain the same owner and replay admission count. See the
[timeout contract](modules/proxy-gateway/compatibility.md) and
[configuration upgrade](upgrade-guides/next/generation-timeout-policy.md).

Error reporting uses runtime-specific Electron and Node SDK adapters. The logger submits one
isolated bounded Schema summary per preparation, subject to consent and an available DSN.
Desktop preference effects are serialized and forwarded to the selected core through a typed
private configuration operation. Core initialization follows profile ownership acquisition;
shutdown bounds reporting flush independently from ownership release. Reporting does not own
account selection, quota policy or persisted Responses formats.

## Thought signature ownership

Provider thought signatures are opaque strings. Scoped caches and Thought Store retain the
received value. Generic signature readers never decode Base64 as UTF-8: ASCII-compatible
protobuf bytes are still binary data. Google internal generation prepares a separate request
copy after history restoration, wrapping only a recognized raw Claude signature once.
Anthropic response adapters unwrap only the recognized Google wrapper for client output;
their caches retain the upstream value. OpenAI non-streaming adapters that reuse that mapper
receive the same conversion. Other OpenAI response adapters preserve the upstream value.
Unknown encodings, malformed Base64, additional wrapper layers, surrounding whitespace and
validation placeholders are unchanged. Known format detection uses canonical standard Base64,
the Claude marker or known protobuf prefix, with at most two decode layers and a 1 MiB input
recognition budget. It is a structural heuristic, not cryptographic validation.
Empty signatures are omitted.
Generation requests supplying both signature aliases must provide equal values or a recognized
raw/wrapped equivalent pair. Native Gemini validates before selecting an account; direct
generation and warmup transports validate before history ingestion, attempt auditing or HTTP.
Conflicts return a typed 400 naming only the content/part position. Empty versus nonempty is
a conflict. Equal placeholders retain their existing target-model behavior; this check does
not establish their validity.
Known signature formats are checked against the routed model family before account selection
and again at the internal transport boundary. Recognized Claude material cannot enter a
Gemini-family history; recognized Gemini material cannot enter a Claude-family history.
The known placeholder is accepted only for Gemini targets. Unknown opaque values remain
unchanged, but a recognized signature cannot be used when the target family is unknown.
These structural checks are not cryptographic verification or proof of provider acceptance.
Product-facing Google generation validates upstream aliases before response capture or
mapping. Conflicts produce a safe typed 502 and cannot trigger endpoint failover, protocol
fallback or account rotation. Streaming generation holds each complete SSE event until
validation, including a final event without a blank delimiter. It reuses the bounded audit
parser's original parsed object and frame segments without a second JSON parse, serialization
or whole-frame concatenation. The existing event cap also bounds this validation; an oversized
event fails the generation stream and closes its source. Audit observers retain their
sanitized contract and ordinary audit capture retains its existing behavior. An upstream
conflict discards the physical round's staged Thought capture; already forwarded
events retain their transport semantics. Raw diagnostic forwarding and countTokens
retain their existing contracts.
Previously corrupted client histories or persisted records are not rewritten. The existing
targeted invalid-signature recovery remains available where supported. See the
[encoding decision](../.agents/notes/implemented/bug-fix/2026-10-13-opaque-thought-signatures.md)
and [known-format decision](../.agents/notes/implemented/bug-fix/2026-10-18-known-thought-signature-formats.md).

New complete Thought Store captures use a physical operation ID, with a complete
canonical business-history prefix as a bounded older-recovery candidate. Independent
identical replies remain distinct. Streams publish complete recovery state only
after successful upstream end; original completion controls durable tool-reference
expiry. Schema 3 adds provenance/references while preserving schema-2 entities and
the explicit schema-0/1 replacement policy. See
[diagnostic retention](modules/proxy-gateway/diagnostic-retention.md#reasoning-history-management)
for limits, legacy ownership and recovery.

Thought client scopes share session hint and caller normalization. Explicit deletion
coordinates the registered signature and Responses owners, including live socket
transcripts, with per-owner completion receipts. The stores retain separate commit
boundaries; unavailable owners and failed JSON replacement remain unconfirmed.
Responses metadata has one lazy selected-process owner across gateway stop/start;
Nest owns its current private-media facade rather than creating another JSON writer.
Terminal diagnostic shutdown also closes and strictly flushes this metadata owner.

Legacy Thought Store ingestion matches equivalent non-placeholder signatures before tool IDs and
fingerprints. Only recognized Claude raw/wrapped forms share a separate comparison
representation; stored values are not canonicalized. Different nonempty signatures prevent a merge in memory, SQLite and cold
hydration, even when a tool ID is reused. Restoration with an explicit recognized signature
requires an equivalent stored value; a missing match leaves that turn unchanged. Signature
equality establishes association, not provider acceptance. Unsigned history retains its
signature matching behavior. See the [matching decision](../.agents/notes/implemented/bug-fix/2026-10-18-signed-thought-history-matching.md).

Thought Store applies the same registered model compatibility policy as SignatureStore
to restoration and every record merge path, including SQLite and cold hydration.
It derives compatibility from recorded model names and the routed request model.
Broad legacy family labels cannot authorize a match. Known variants use their canonical
model; unknown models require exact normalized names, and missing model provenance
prevents automatic matching. The native `models/` resource prefix is normalized.
Records remain available for inspection. This model association does not recognize or
verify a signature's format. See the [model ownership decision](../.agents/notes/implemented/bug-fix/2026-10-18-thought-record-model-ownership.md).

Unresolved tool-history signatures remain absent after scoped recovery. Native Gemini envelopes,
Claude request mapping and Thought Store restoration do not generate validation placeholders.
SignatureStore excludes the known placeholder from its session and tool indexes. Native
function-call aliases are completed only from supplied values. Clients that relied on the
former fallback should follow the [upgrade guide](upgrade-guides/next/preserve-tool-signatures.md).

Claude request mapping limits fallback from a thinking block to its own message
and leaves mapped tool results unsigned. Explicit tool-use signatures and scoped
tool-cache recovery keep their precedence. Thought Store reasoning restoration
preserves independent supplied function-call signatures in either alias, including
short opaque values; it does not overwrite them with one record-level value.
Thought Store retains exact per-part provenance and recovers an unsigned tool only
from a unique name/argument-digest/call-ID match. Reasoning signatures do not supply
missing tool signatures. See the
[part-ownership decision](../.agents/notes/implemented/bug-fix/2026-10-18-thought-signature-part-ownership.md)
and the [durable part-signature contract](../.agents/notes/implemented/bug-fix/2026-10-18-thought-part-signature-persistence.md).

OpenAI Chat and Anthropic Messages derive an in-memory signature scope from the proxy
credential digest, a client session hint and a conversation content anchor. Session hints
come from session/conversation headers, query parameters, then body metadata. The anchor
contains the initial user content, leading system/developer instructions and full tool identity, so a shared
user ID or reused session ID cannot replace conversation ownership. Appended turns retain
the anchor; changed initial context produces a cache miss. Identical context and hints under
the same credential produce the same scope; clients that need independent identical
conversations must supply distinct session IDs.

Chat, Messages and native Gemini use the same bounded client-hint resolver. In-scope product
headers have a fixed priority, followed by sorted generic session headers, aliases,
the request URL query, body and metadata. MCP/request/trace/correlation identifiers
are excluded from generic session headers. Header names are case-insensitive; IDs
retain case and punctuation, trim outer whitespace and accept at most 128 Unicode
code points. Invalid or conflicting candidates fall through without truncation or
character deletion. Scope results include only source/field/count diagnostics, not
raw hint values. Existing metadata user-ID fallback remains a hint, never a tenant.

The `scope:v5` namespace separates these in-memory protocol signature keys from earlier
keys without fallback or deletion. Anonymous tenant identity is distinct from a
credential whose literal value is `anonymous`; equivalent Bearer/API-key credentials
retain equivalent identity. All initial contiguous system/developer messages
participate in the Chat anchor; later additions do not. Empty user preambles remain
ignorable. Equivalent text tasks and ordinary function declarations have a common
`session:store:v2` identity across Chat, Responses, Messages and Gemini. An explicit stable hint
produces a separate `session:affinity:v1` account key without the task anchor;
otherwise affinity uses the store key. Signature keys retain protocol isolation
until provenance rules explicitly permit reuse. Function names, descriptions and
complete parameter schemas participate; developer roles remain distinct from
system roles. Text part boundaries are preserved. Known mixed text/inline-image tasks
share a logical anchor using normalized image MIME and a bounded fingerprint of the
complete encoded payload. Part order stays significant. The initial task and current
instruction/tool context have separate fingerprints, composed into the logical anchor.
The new namespaces intentionally
cold-miss older keys. Remote references, non-image media,
explicit high/low detail, built-in tools and unknown extensions retain protocol-scoped
structured anchors. Fingerprinting itself does not decode media or serialize full messages.
Native Gemini passes affinity through unary/streaming text and image selection paths;
binding still occurs at the existing successful-operation boundary.

Responses HTTP and WebSocket upgrade contexts carry actual credentials, headers and URL.
Preparation admits/normalizes inline media before fingerprinting; trusted execution reuses
that admitted request. Initial identity records client/content origin and a fixed-size task
digest, captured before historical media is reduced. Equivalent hint-free tasks use content
identity without treating random response IDs as client hints. Owned continuation and restart
restore the initial task digest and an explicit client root even when a later header is omitted.
Current initial instructions and tool identity still participate independently, so meaningful
context changes split the logical store. Public response IDs and signature provenance remain
under their existing owners.

Persisted Responses history checks the creating caller before read/delete/continuation or
WebSocket durable cursor admission. The active file remains `openai-responses-sessions.json`.
The current strict decoder rejects records without caller ownership and initial task identity;
the first store access drops those records and atomically replaces the active file. Other
historical filenames are not searched or imported. Missing ownership cannot be claimed through
the public history API. Earlier cursors are unavailable even when their caller ownership is
valid. No encryption is added.
WebSocket completions use the HTTP Responses history writer before completion is delivered.
New connections can restore an owned saved cursor, including its model and transcript;
subsequent appends retain that recovered history. Explicit `store: false` keeps only the
connection-local transcript. Each executing message owns a separate audit parent and upstream
attempt context, with bounded redacted SSE capture. See the [history security and upgrade contract](modules/proxy-gateway/security.md#responses-history-ownership),
[client-hint decision](../.agents/notes/implemented/bug-fix/2026-10-17-client-session-hints.md)
and [initial identity decision](../.agents/notes/implemented/bug-fix/2026-10-17-responses-initial-identity-metadata.md).

Generated Chat/Responses/Messages/Gemini calls pass an explicit upstream identity
derived from the selected account and tenant-isolated logical store. The internal
`request.sessionId` is a SHA-256-derived signed 64-bit decimal string; it is stable
for that account/store at recovery generation zero. The request ID has a stable
store-derived conversation segment and a fresh timestamp/random trajectory for each
actual content send, including endpoint failover and explicit-cache rejection.
Responses composes the saved initial task identity with current context, so reducing
historical media does not change the task's upstream identity. Explicit client hints retain
their account-affinity semantics; content-origin requests use their logical store.
The client owns final envelope decoration and audit/capture uses the actual attempt
body. It clones only the envelope and inner request wrapper, preserving shared large
content. Count-token, warmup and raw passthrough callers without explicit identity
keep their existing transport contract.

The Gemini client retains at most 500 account/store identity records for one hour of
inactivity using a monotonic clock. An explicit input-token-limit HTTP 400 before a
response stream is returned permits one additional content send, with a fresh scoped
session identity and the complete prepared input. Its credential/model stay fixed;
the lease must still be eligible, the request uncancelled, and the original client-call
timeout budget unspent. A shared logical-call budget prevents another recovery through
account, project, signature or aggregation fallbacks. Recovery dispatch itself disables
endpoint/project fallback. A failed recovery terminates protocol fallbacks and retains
the first failure as its cause when the final error has no existing cause. It does not
trigger account penalties through the ordinary retry loop. Actual sends retain their
existing audit/capture records. Recovery never begins after returning a provider stream.
Concurrent failures of one identity share one replacement. Evicted/expired in-flight
records cannot recreate recovery state; a new recovery incarnation avoids reuse of an
old bumped session. Local history is neither compressed nor cleared. This cache stores
identities only and is not persisted. Permanent cloud-account deletion also clears that
account's recovery records in the running gateway, independently of lease cleanup success.
Late invalidated frames cannot overwrite a newly added record, and ineligible captured
leases cannot admit new recovery metadata. This does not clear conversation history.
Targeted session/global Thoughts/Responses cleanup remains separate joint lifecycle work.
See the [recovery decision](../.agents/notes/implemented/bug-fix/2026-10-17-bounded-upstream-session-recovery.md)
for limits and the remaining joint lifecycle work.

Anchor fingerprints traverse supported JSON-shaped values iteratively, framing
types and lengths and sorting object keys. Message/media strings are fed to SHA-256
in at most 32K UTF-16 code-unit writes, preserving surrogate units without creating
a complete serialized copy. Array order remains significant; absent object fields
are not invented. Cycles and non-JSON values fail before account selection. This
stabilizes object-key order within a protocol; it does not by itself equate different
protocol content shapes or tool schemas.

Empty user preambles are ignored. Without meaningful user content, the complete available
history becomes the anchor; an empty history receives a fresh scope and cannot recover a
signature from another request.

Account affinity uses the session hint when available and the content anchor otherwise.
Signature ownership always includes the content anchor. Cache keys contain digests, never
credentials or conversation text. The signature store refuses unscoped reads and writes.
Unsigned historical tool calls recover only a matching scoped tool-call ID and tool name,
subject to effective model compatibility. They do not borrow the latest signature from a
session or from another request. Explicit signatures carried by the request remain intact.
Responses continues to use its committed response/parent IDs for signature lineage.

See the [ownership decision](../.agents/notes/implemented/bug-fix/2026-10-09-signature-session-isolation.md)
for failure behavior and the limits of content-derived identity.

## Settings interfaces

The renderer reads and updates proxy/runtime settings through config.service, account notification
thresholds through config.accountAlertPolicy, and window/UI preferences through config.desktop.
The corresponding query cache keys are serviceConfig, accountAlertPolicy and desktopPreferences.
After a service settings write, the renderer cancels outstanding reads for the exact
serviceConfig key before publishing the committed snapshot to all observing pages.
The private standalone RPC uses serviceConfig and accountAlertPolicy; the selected configuration
adapter delegates to the desktop service or the standalone core. The service schemas and operations
live in src/modules/config/service-config.\*. These interface names do not change the existing
configuration file locations or stored account alert settings.

Upstream proxy settings require a saved HTTP(S) URL before enabling. Clearing the URL disables
the proxy in the same serialized configuration write. Secret-presence metadata reports whether
the address is valid without exposing it. Legacy invalid enabled configurations remain editable;
unrelated settings writes do not silently change their routing. Google login checks the proxy
before returning an authorization URL and reports a fixed configuration failure through both
desktop-embedded and standalone-core adapters. Configuration changes during authorization are
checked again before token exchange. Invalid configurations never fall back to direct requests.

## Renderer state

TanStack Query owns remote account data, configuration and mutation results. The account page
uses a [page-scoped Zustand store](../src/modules/cloud-account/stores/AccountSelectionProvider.tsx)
for batch selection. Cards subscribe to their own selected flag; select-all and batch controls
subscribe to derived values. Bulk operations read the current selection when invoked and
exclude accounts hidden by the current filter. Selection is not persisted and starts empty
when the page remounts.

Login and file dialogs own their input, open state and mutations. Authorization-code input
stays local to the login dialog and does not enter the selection store. Quota display
preferences retain their existing local-storage codecs. The renderer Vite configuration
enables React Compiler to memoize eligible components and calculations; subscriptions still
determine which state changes trigger rendering.

Account cards select only their own model-availability entries from the shared gateway query.
Traffic Monitor keeps its statistics query, search draft and live-update counter in separate
components. Statistics polling and queued notifications do not update the request table.
The existing list polling, detail refresh, category filtering and manual refresh policy remain
in effect; these UI states are not copied into a global store.

## Classic terms retention

Classic cloud and local switches share one runtime coordinator with a native Windows hot attempt
and one full-restart recovery. Account owners finalize state and reporting once; closed attempt
evidence survives successful recovery. See [Classic switching](modules/antigravity-runtime/classic-switch.md)
for selection, consent readiness, failure boundaries and diagnostic ownership.

The antigravity-runtime module owns Windows Classic terms retention. Cloud accounts and local
snapshots pass the target email into the shared switch flow. For credential-store Classic
clients, the flow captures the official last-accepted record before closing the captured client,
then saves and restores the selected account's observed record after confirmed exit and credential
write, before launch. The history is scoped to the canonical profile and installation revision.
The first observation adopts the existing official record as its baseline; later installation
changes invalidate that baseline. Standard/GCP type is the observed official value, and the
client remains responsible for checking its current required type.

The bounded Manager-owned history file contains account digests and closed terms-type values.
The official file keeps its existing format; only the two consent fields are merged by atomic
replacement. Invalid official JSON aborts without replacing it. History and official writes must
succeed before launch. A prelaunch failure rolls back only consent fields when they still match
this invocation's write. An attempted or uncertain launch prevents file rollback against a possibly
running client. Credential injection retains its existing failure semantics; consent rollback does
not imply credential rollback. See [the storage and privacy rules](modules/antigravity-runtime/security.md#classic-terms-state).

## Runtime topology

Playground execution follows the selected gateway adapter. In standalone-core mode, the desktop
forwards typed execution and comparison inputs over private RPC; the core owns gateway status,
API-key access, HTTP generation and shutdown draining. Cancellation propagates across both
transports. A remote failure does not select embedded execution. See
[Playground execution](modules/proxy-gateway/account-leases.md#playground-execution).

```plaintext
Renderer (React, TanStack Router and Query)
    |
    | window.electron + typed ORPC client
    v
Preload (contextBridge and MessagePort transport)
    |
    v
Electron Main
    |-- ORPC router composition
    |     `-- feature-owned routers and handlers
    |-- application lifecycle, windows, tray and updates
    |-- SQLite and OS credential stores
    `-- desktop-embedded NestJS + Fastify gateway
          `-- OpenAI, Anthropic and Gemini-facing adapters
```

The Electron main process is the trusted application host. The renderer is treated as an untrusted UI process and receives only the APIs exposed by [src/preload.ts](../src/preload.ts). The preload creates the MessagePort transport used by the renderer-side ORPC client in [src/ipc/manager.ts](../src/ipc/manager.ts). Main-process RPC handling is installed by [src/ipc/handler.ts](../src/ipc/handler.ts).

An explicitly launched standalone Node core is also available through `pnpm run build:core` and `pnpm run start:core`. [src/core/main.ts](../src/core/main.ts) initializes the existing account persistence and local database, then starts the existing NestJS gateway when the saved proxy configuration enables auto start. It exposes status and shutdown through a Fastify HTTP server bound only to a Unix socket in a private runtime directory or a Windows named pipe. Unix profiles whose runtime directory would exceed the platform socket-path limit use a private hashed directory under the system temporary directory. Before either runtime loads profile configuration or opens account/database storage, it claims the same process-lifetime profile ownership endpoint. Diagnostic output paths do not select the ownership endpoint. Parallel desktop tests isolate both the home directory and Electron user data. An existing owner makes the other runtime fail closed with the owner kind and PID. Stale Unix socket recovery uses an exclusive guard so competing starters cannot both claim the endpoint. Desktop-embedded ownership remains the default. The desktop can instead attach to a verified standalone core through the startup composition described below. The service launcher allows a bounded 90-second readiness budget for cold bundled/native module loading; a successful start still requires a running management response and the desktop verifies the same profile, epoch, PID and live lease before selecting the owner. It launches at most one child per invocation while waiting.

The same private endpoint hosts a separate [core application RPC router](../src/core/rpc/router.ts) under `/rpc`. Its oRPC client uses the existing local pipe/socket and offers ping, gateway status, context-cache counters, gateway start/stop, credential-free cloud-account summaries, strict cloud-account views, manual quota refresh, proxy replacement/removal and account deletion. Application calls are accepted only while the core is running; shutdown closes admission, cancels and drains warmups, and drains the management server before stopping persistence or releasing profile ownership. Long-running account mutations have a separate bounded client and server timeout because they can call several upstream endpoints. Electron's existing MessagePort router delegates gateway status, context-cache reads, start and stop to an explicitly selected [gateway adapter](../src/modules/proxy-gateway/ipc/gateway-adapter.ts). Default desktop startup selects the desktop-embedded implementation; the standalone-core implementation calls the core RPC client and propagates transport failures without falling back to desktop-embedded state. Both runtimes use the same [gateway lifecycle service](../src/modules/proxy-gateway/services/gateway-lifecycle.service.ts) to serialize start and stop. Core management status follows completed standalone-core lifecycle mutations. The cloud-account list, manual quota refresh, IDE sync, proxy writes, deletion and OAuth-client preference follow the same pattern through a feature-owned [account adapter](../src/modules/cloud-account/ipc/cloud-account-adapter.ts). Its desktop-embedded and core RPC list paths share the [list service](../src/modules/cloud-account/services/cloud-account-list.service.ts), including active-target resolution and the legacy OAuth-client-key backfill. Default Electron startup selects the desktop-embedded account adapter; standalone-core failures do not fall back to local persistence. Legacy local-account operations also follow the selected owner described below; desktop ownership composition follows the startup mode. Configuration key generation uses the selected service adapter. The cloud-account list and account-returning mutations project an explicit [renderer view](../src/modules/cloud-account/services/cloud-account-view.ts) before crossing MessagePort; internal account services retain the full account model.

Use `service ready` to distinguish a live standalone management endpoint from a locally
usable gateway. The private management check requires a listening gateway, a readable
account table and an available model in the current lease cache. It makes no upstream
request. The CLI prints a bounded state (ready, core-stopped, gateway-stopped, database-unavailable,
catalog-unavailable or no-models). It returns 0 for ready, 3 for a negative result and 1 for a management
failure or timeout. The management client timeout is five seconds and the read-only
database probe allows 250 ms for lock contention. These checks cannot confirm provider
reachability or guarantee that a subsequent request will succeed.

The Node CLI in [src/cli](../src/cli) builds independently and offers `service status`, `service ready`, `service start`, `service stop`, and `account login`. It uses Commander for command parsing and a typed, version-checked client over the local management endpoint. `service start` checks profile ownership before launching a detached child, rejects a desktop owner and waits for an already starting core to become ready; `service stop` waits for endpoint disappearance after the shutdown acknowledgment. `account login` starts the core if needed, uses the core's active/default OAuth client, prints a Google authorization URL for a browser on the same machine, and polls for a safe account summary. The Node core owns a temporary loopback callback listener and performs the token exchange and local SQLite account enrollment internally. Neither command sends account credentials or API keys through the management protocol or child arguments.

IPC audit captures track RPC matching, input decoding, business execution and output encoding through the standard-handler interceptor. Capture draining waits for admitted business work to finish. Response transmission has its own transport lifetime, so a desktop disconnect cannot retain a completed business operation during Core shutdown.

Session Activity skips traffic audit for periodic reads (`list`, `listPage`, `detail`,
`agentContext`, `timeline` and `nativeTraffic`). Explicit `open` and `toolPreview` requests
remain eligible for capture.

The first Session Activity page returns a scan ID even when the initial scan finds no rows.
The main process groups file notifications by data directory and session ID. Transcript,
annotation and session database changes refresh the affected sessions. Summary database
and WAL changes refresh that directory's index. SQLite shared memory notifications do
not trigger reads. Leaving the page cancels the scan. A transport abort releases an
in-flight scan, and a scan left between requests expires after one minute.

Detail refreshes reuse parsed steps from both transcript files. An append checks the
previous file boundary before reading new bytes. A changed file identity, truncation
or same-size rewrite resets the cursor. Each data directory retains the last detail
index lookup while the database metadata stays unchanged. A nonempty WAL or rollback
journal bypasses that cache. Opening a session always queries the index directly.

Startup conflict messages name the runtime that owns the application data. When standalone Core
blocks desktop startup, the dialog offers Cancel and Restart and explains that stopping Core
interrupts its proxy. Restart requests graceful shutdown for the verified Core and schedules a
desktop relaunch after the Core releases ownership. If verification or shutdown fails, the dialog
gives the CLI's `service stop` command for manual recovery. When an embedded desktop session blocks
Core startup, the terminal tells the user to quit the desktop app from its tray or application
menu before retrying.

Detached Core launches retain the parent's uppercase and lowercase `HTTP_PROXY`, `HTTPS_PROXY`,
`ALL_PROXY` and `NO_PROXY` variables through the existing environment allowlist. Values remain
unchanged so each request client retains its routing precedence and bypass behavior. Official
clients launched by that Core inherit the retained environment. The launcher continues to exclude
Node injection variables and arbitrary secrets; it does not log proxy values, which can contain
credentials. Changes to the parent environment require restarting an already-running Core.

CLI-only command parsing, output and detached process launch belong in `src/cli`. `src/core` owns the standalone service and its local transports because Electron standalone-core adapters and the CLI both use those contracts. The local RPC HTTP client uses Axios over the private socket or named pipe; the profile lease retains a raw `node:net` protocol to claim ownership before either runtime starts HTTP services.

Cloud-account quota refresh lives in the [feature service](../src/modules/cloud-account/services/cloud-account-quota-refresh.service.ts), which can run under Node without importing Electron IPC. It preserves token refresh, quota and credit retrieval, cached rate-limit fallback, account status, validation health and capability failure updates. The desktop composition updates the tray on primary success and schedules [Node-safe weekly warmup](../src/modules/cloud-account/services/cloud-account-weekly-warmup-runner.ts) on either success path. Core RPC uses the same quota service and schedules warmup without desktop effects. The post-import task calls the quota service and schedules warmup without updating the tray. The monitor retains polling and notification policy while delegating warmup execution and post-warmup quota writes to that runner. The standalone core configures the warmup executor without starting the desktop monitor. Shutdown closes account-mutation admission and drains admitted refreshes, IDE sync operations and warmups before stopping persistence and the gateway. Desktop-embedded remains the default account ownership mode.

IDE account sync runs through the [feature-owned import service](../src/modules/cloud-account/services/ide-account-sync.service.ts) in the process that owns account persistence. The account adapter and core RPC return only a strict cloud-account view or null. The renderer receives stable sync failure categories instead of provider messages, local database paths or stacks. Standalone shutdown drains admitted sync operations before releasing profile ownership. The underlying IDE token extraction and account merge policy remain in the existing import adapter.

Cloud-account switching runs in the [Node-safe feature service](../src/modules/cloud-account/services/cloud-account-switch.service.ts) under either account owner. The service keeps the existing switch guard, token refresh, enterprise project resolution, target-specific credential injection, identity profile, process lifecycle, active-account persistence and switch metrics. The desktop wrapper adds only the tray update. The renderer's account adapter selects desktop-embedded execution or the private core RPC; both validate the account ID and target and return stable error categories. Core shutdown stops admitting new account mutations and drains admitted switches before persistence teardown. Desktop shutdown also closes switch admission and waits for admitted switches within its existing three-second forced-exit window. Desktop-embedded remains the default ownership mode.

Cloud-account identity-profile reads and mutations run through the [account-owned profile service](../src/modules/cloud-account/services/cloud-account-identity-profile.service.ts). The account adapter selects desktop-embedded execution or private core RPC with the same capture, generation, binding, history and baseline policy. Renderer and core RPC use strict, bounded profile transport schemas while the existing persistence codecs continue to normalize legacy stored profiles. Core shutdown drains admitted profile mutations before account persistence stops. Opening the identity storage folder remains a desktop-only shell action.

Cloud-account backup and restore use the [owner-side file service](../src/modules/cloud-account/services/cloud-account-file.service.ts). Electron main opens system file dialogs and captures the selected account adapter before selection. The desktop-embedded owner reads or atomically writes the file; the standalone-core adapter sends only a bounded path and operation options over private RPC. React receives saved/cancelled status or a bounded import summary, never file contents or paths. The owner parses the backup and applies the merge, overwrite or skip-existing strategy. The owner schedules quota hydration, warmup and account-cache reload for successfully imported accounts. Standalone-core imports join account-mutation admission and drain. Electron still selects desktop-embedded ownership.

Auto-switch settings, model policy, force polling and weekly-warmup configuration follow the selected account adapter. The [Node-safe monitor](../src/modules/cloud-account/services/CloudMonitorService.ts) preserves token/quota/status polling, target selection, five-minute scheduling, focus debounce and one active poll. The standalone core starts recurring maintenance only when auto-switch or weekly warmup is enabled. Auto-switch calls the owner-side switch policy directly. Electron configures [desktop effects](../src/modules/cloud-account/ipc/cloud-monitor-desktop-effects.ts) for quota/credit/switch notifications and tray updates; the core has no OS notification delivery. Window focus starts local polling only for desktop-embedded ownership, while explicit refresh delegates to the selected owner. Disabling both background features stops the scheduler. Shutdown closes monitor admission and drains admitted polling and warmups before releasing persistence and ownership. Settings writes and force poll use the long account-work RPC contract and stable errors. The Electron owner selector remains desktop-embedded.

The account adapter also reads security status from the selected account owner. Validation-link lookup runs in that owner's [account service](../src/modules/cloud-account/services/account-validation-link.service.ts), which accepts only a bounded trusted Google HTTPS URL. In standalone-core mode the URL crosses the private core RPC to Electron main, where it is validated again before opening the system browser. The renderer action returns no URL and reports only stable failure categories. These short operations do not join the long-running account-mutation drain set.

Desktop Google login uses the same [owner-side OAuth session service](../src/modules/cloud-account/services/headless-oauth-session.service.ts) as the standalone core. The renderer route selects the account adapter. Its [desktop-embedded composition](../src/modules/cloud-account/ipc/desktop-oauth-login.ts) enrolls in Electron main; its [standalone-core composition](../src/modules/cloud-account/ipc/standalone-core-oauth-login.ts) starts and polls a core-owned session over the private management endpoint, opens only a validated authorization URL in Electron main, and reads the strict account view from core RPC. An optional OAuth client key is captured atomically when the core session starts. Browser callback completion adds the account automatically. The desktop also keeps the manual authorization-code field: while a login is pending, a pasted code goes through a bounded renderer request to the selected owner, which exchanges it with the same client and redirect URI. Callback and manual submission compete for one session; only the first can enroll. The renderer receives only a strict account view or stable failure category; tokens, callback state, session IDs and authorization URLs stay outside React. The desktop no longer starts a separate fixed-port callback server or delivers callback codes through preload. Desktop shutdown cancels its pending session; the core finishes any enrollment already admitted. Desktop-embedded shutdown drains accepted enrollment before gateway teardown within its bounded exit window. Electron still selects desktop-embedded account ownership at startup.

Standalone account owners publish quota, credit and successful switch hints in a bounded [in-memory journal](../src/modules/cloud-account/services/account-owner-events.service.ts). The private read-only RPC returns an epoch, monotonic cursor and at most 32 events from a 128-entry journal. Standalone-core Electron composition starts a sequential presentation pump after tray initialization and resolves display data through strict owner account views. Epoch changes reset the cursor; duplicate events and presentation failures never replay account mutations. Overflow drops the oldest presentation hints. Desktop-embedded composition presents effects directly and does not consume the journal. Tray switch and refresh actions delegate to the selected account adapter. Shutdown stops and drains the presentation pump.

Local-account discovery, validation, confirmation, discard and post-import status use the selected account adapter. The [coordinator](../src/modules/cloud-account/local-import/local-account-import-coordinator.service.ts) retains credential material in short-lived owner memory and returns only strict bounded summaries and an opaque UUID. Electron binds each capability to its creating adapter instance; reselection rejects old capabilities. A restarted core has no matching session. Confirmation consumes the capability before persistence and joins account-mutation drain. Shutdown clears reusable sessions, waits for admitted preview/confirmation work and then drains owner-side hydration/cache tasks. An in-flight preview cannot create a capability after admission closes or reopens. Discovery and deduplication policies remain unchanged; oversized transport summaries fail closed.

Switch diagnostics follow the selected account adapter and use a strict read-only core RPC. Metrics, switch guards and device-hardening safe-mode state belong to the process performing switches, as indicated by an explicit provenance and volatile process epoch. Restart creates a new epoch without merging counters from Electron. Failed-switch messages are fixed public text; reasons and hardening stages are closed enums. Guard summaries expose at most 128 queued owners while retaining the total pending count. Diagnostic reads do not join account-mutation drain or modify hardening state. An unavailable standalone-core owner produces a stable error instead of desktop-embedded counters.

The settings editor includes the original non-secret values of edited proxy fields in
`expectedProxy`. The serialized owner compares these fields before writing. Nested settings
compare only edited properties, while mappings, routing rules and arrays compare as whole values.
A conflict leaves the service patch unapplied and the draft visible. Reopen settings to review
the current values. Calls without this optional condition retain partial-update semantics.
Audit settings continue to require their own revision.

Configuration uses separate ownership contracts. The selected configuration adapter reads and serializes runtime/proxy changes in the owner, preserves the existing `gui_config.json` durable format, and applies gateway changes only in that process. Persisted changes return `applied`, `restart-required` or `partial-failure`, including affected fields and safe diagnostic references. Application failure does not roll back a successful durable write. Admitted configuration work drains during shutdown. Executable paths and arguments are owner settings; binary patch preparation reads the current owner snapshot. [Gateway settings and runtime state](modules/proxy-gateway/settings-runtime.md) defines patch, startup-choice, recovery and consumer behavior.

Electron stores desktop preferences in versioned `desktop-preferences.json` under its user-data directory. Its first read seeds only desktop fields from the legacy GUI file; subsequent reads never reseed. The interface language defaults to English when neither file supplies a language preference. Desktop writes have no shared-profile effects and remain available when the standalone-core owner is unavailable. The settings view combines these independent sources for display and sends only changed fields to their owning contract. Alert policy retains its effective SQLite settings source through a separate selected-owner API; stale same-named GUI fields are not promoted into monitoring policy. Startup consent reads use the desktop file when present, with a read-only legacy fallback before its creation.

Ordinary owner configuration snapshots exclude API keys and upstream proxy URLs. Dedicated reveal, replace/remove and key-generation operations support explicit user actions. Generation returns safe presence metadata; reveal values stay outside query caches. Standalone-core errors never fall back to desktop-embedded configuration.

Local Antigravity IDE account snapshots, switching/restoration, deletion and identity operations use the selected local-account adapter and the same Node services in both owners. Credential-bearing backups and their paths stay in owner storage; normal list/snapshot responses are strict bounded metadata views. The unused raw backup/restore IPC actions are removed. Existing same-email replacement, identity history, switch guard and target-specific SQLite versus credential-store behavior are preserved. All accepted local-account operations are tracked, mutations are serialized, and shutdown closes admission and drains reads/restores/identity writes before teardown. Opening the identity storage folder remains an Electron shell action. Standalone-core failure never executes desktop-embedded persistence.

OpenCode status, synchronization, configuration preview, restore, clear and dedicated-key revocation run through the [selected integration owner](../src/modules/proxy-gateway/opencode-sync/opencode-owner.service.ts). The same Node service retains external plugin v3 account selection and configuration backup/recovery policy in both runtimes. Reads and writes share a serialized queue, including awaited installation detection, and are admitted and drained before profile teardown. Default Electron startup selects desktop-embedded ownership; the standalone-core adapter propagates failures without local file or credential fallback. The renderer receives bounded location metadata and a redacted configuration preview, never account refresh grants or dedicated keys.

Audit body file export uses the [selected file owner](../src/modules/proxy-gateway/audit/audit-file-owner.service.ts). Electron captures the current adapter before showing the save dialog, then passes only the selected absolute destination and body ID to that owner. The owner streams existing audit pages into a restrictive sibling temporary file, synchronizes it and atomically replaces the destination. Renderer responses contain saved/cancelled status only. Exports above the ordinary RPC response limit never transfer body content through control RPC. Admission and drain keep accepted exports ahead of persistence teardown.

Audit list/filter/detail, body paging/search, statistics and delete/clear/repair use the [selected audit owner](../src/modules/proxy-gateway/audit/audit-owner.service.ts). Its ordinary responses reserve envelope space below the existing 1 MiB transport ceiling. JSON-expanded body pages defer whole chunks to the next cursor rather than dropping content. Request UUIDs and existing `admin:<integer>` record IDs remain supported. Up to 128 admitted operations share a serial queue and drain before persistence teardown. A bounded owner journal delivers reference events through epoch/cursor polling; overflow or owner restart causes a renderer refresh, window closure stops polling and selection changes discard stale replies.

The [IPC recorder](../src/modules/proxy-gateway/audit/ipc-audit-recorder.ts) supports explicit desktop-embedded or standalone-core selection. Desktop startup still selects desktop-embedded ownership. Standalone-core capture opens an owner-local parent and asynchronous request context through an epoch/UUID capability, preserving route exclusions and session aliases. The private transport carries that capability on business calls to the same endpoint; the core restores its parent, shared attempt sequence and Thought session without accepting caller-supplied parent IDs. Endpoint changes and stale capabilities fail closed. Up to 128 captures expire after five idle minutes; active owner calls postpone expiry. Core shutdown drains active calls and marks abandoned payloads incomplete before persistence teardown. Desktop quit drains admitted IPC handlers under its existing forced-exit bound.

Input/output capture reuses the existing incremental redactor in main and sends sequential UTF-8-safe 64 KiB base64 chunks. Only `/rpc/ipcCapture/append` and `/rpc/ipcCapture/appendMetadata` permit a 96 KiB request envelope; ordinary control calls retain 4 KiB. The owner acknowledges SQLite writes, enforces the existing 100 MiB stored-body ceiling, validates sequence/encoding/accounting and verifies complete nonoversized hashes. Logical size and full hashes for oversized bodies come from the trusted main serializer. Persistence queue rejection produces an incomplete body while retaining the business result.

Capture metadata preserves the existing direct/nested model extraction and sanitized error snapshot, including its stack. Values that exceed the small control envelope use the metadata chunk lane. A preparing capability cannot execute business calls until its input metadata is complete; input fields become immutable afterward. Each metadata field has a 100 MiB byte ceiling and the owner retains at most 256 MiB across capabilities, releasing reservations on completion, expiry or drain. Stored session IDs retain their original value; the existing Thought session-key normalization remains separate. Production forced-exit timing and whole-application selection remain cutover gates.

Thought session/record summaries, statistics and delete/clear/repair use the [selected Thought Store owner](../src/modules/proxy-gateway/thought-store/thought-owner.service.ts), including metadata-only maintenance audit events. Explicit single-record detail and cURL export use owner-local content capabilities. Each capability binds its epoch, UUID, purpose and resource, expires after five minutes and supports sequential 64 KiB base64 chunks. Each content owner retains at most four capabilities and 256 MiB of body buffers. Thought text retains its 64 MiB ceiling; visible text and nullable signatures are separately sized and reconstructed in Electron main. The combined record body has the explicit 256 MiB transfer budget. Ordinary summaries and metadata stay below the normal response cap. The unused all-records `thoughtSession` IPC route is removed; the existing HTTP/server session API remains.

cURL construction retains its 8 MiB replay-body limit, explicit current-key opt-in and upstream-credential prohibition. Final shell quoting can expand the command, so its capability permits up to 64 MiB. Electron main captures the selected owner across opening, reading and cleanup, then immediately writes the command to the clipboard. Renderer responses expose copied status only. Consumed/closed/expired capabilities release buffers; owner drain clears remaining snapshots. These capabilities do not establish whole-application standalone-core ownership.

The core build emits `traffic-audit.worker.js` and `thought-store.worker.js` alongside `main.cjs`, matching the Node services' worker paths. Their SQLite binary must match the standalone Node runtime; the desktop's Electron native binary is a separate runtime artifact. See [worker verification](testing/native-runtime.md#audit-and-thought-workers) for the limited native smoke coverage.

The SQLite transport supports cooperative command yields. A yield returns the command to its
existing priority queue while preserving its pending promise, ID and capacity reservation. Audit
retention owns its continuation in the worker and serializes maintenance/configuration passes;
ordinary reads and writes can run between committed slices. Only the final result/error completes
the original operation. See [gateway retention](modules/proxy-gateway/security.md#proxy-traffic-and-thought-persistence)
for pass limits and partial-state behavior.

Each `BoundedSqliteWorker` instance closes terminally: new reads/writes and lazy startup are rejected as soon as closing starts. Concurrent closes share one result. Accepted commands and the shutdown acknowledgement share the two-second default deadline; termination is awaited even after timeout. Timeout, acknowledgement and termination failures remain observable through the rejected close result.

Audit and Thought Store services distinguish reusable `close()` from terminal `shutdown()`. Process shutdown rejects new reads, capture, repair and configuration work, stops maintenance and gives accepted body/SSE writes, hydration and repair up to two seconds to drain. Accepted repair may finish replacing its worker during drain; once drain finishes or times out, worker access and recreation are sealed. Both stores are attempted even when the gateway was never started or is already stopped, and failed closure propagates. Core shutdown drains standalone-core IPC capabilities before terminal diagnostics and retains the profile lease on failure. Desktop exit uses the same store teardown under its existing three-second forced-exit bound, which can interrupt cleanup.

Audit payload lifecycle, physical disk reclamation, Thought Store compression failures and queue-pressure semantics are owned by the [diagnostic retention reference](modules/proxy-gateway/diagnostic-retention.md).

The [ownership cutover audit](ownership-cutover-audit.md) is a historical snapshot and is not a
current readiness report. Desktop bootstrap selects all migrated feature owners together; native
delivery and platform acceptance determine release readiness.

### Desktop owner bootstrap

The optional `owner_mode` desktop preference selects `desktop-embedded` or `standalone-core` for
the next process start; omission preserves the desktop-embedded default. It lives only in Electron
user-data preferences and is not a shared owner configuration or a live ownership transfer. There
is no production settings control for activating standalone-core mode yet.

[Desktop bootstrap](../src/modules/app-shell/services/desktop-owner-bootstrap.ts) branches before
owner-local initialization. Desktop-embedded mode acquires the desktop profile lease before initializing
account security and SQLite. Standalone-core mode skips that lease and initialization, starts or attaches
through the existing service launcher, and verifies the private handshake twice around the profile
owner probe. Compatibility version, ready state, PID, epoch and profile fingerprint must agree.
No raw profile path or credential crosses this handshake. A failed standalone-core startup exits with a
fixed error and cannot open the profile locally.

The app-shell `standaloneCoreConnection` owns profile-scoped management, owner observation and
verified terminal drain without Electron or owner-local storage. The desktop connection facade
supplies Electron launch context, persisted reporting consent and feature-owner selection. Native
Node composition can exercise the same connection/drain boundary while rejecting Electron imports
and presentation-side SQLite, worker and keyring access.

Only a verified standalone-core owner selects the complete account/configuration/legacy/OpenCode/gateway/
audit/Thought/capture composition, synchronously before MessagePort admission and window creation.
Private desktop requests carry its epoch; a replaced core rejects them before side effects. UI
preferences, windows, tray, updater, chooser and shell effects remain desktop-local. Standalone-core mode
does not start the desktop-embedded gateway or account monitor. Development launch uses Node on PATH and
`dist/core/main.cjs`. Packaged launch resolves `resources/standalone/node/node[.exe]` and
`resources/standalone/core/main.cjs`; missing resources fail closed.

Forge's pre-package hook composes standalone resources through the owning preparation script.
The Windows x64 MSI uses explicit x64 metadata and a stable upgrade family; product codes remain
unique per build. Existing Squirrel installations continue through Electron's native Squirrel
updater and the Squirrel package/feed with the same package identity. The NSIS installer is built
from the packaged Electron app and uses `electron-updater` with a separate architecture-specific
feed. Installed NSIS builds download a verified `.exe` in the background and offer a restart action
after the download completes. Install format is detected from installed package markers; MSI and
unpacked builds use the manual release path. The MSI family applies to MSI-to-MSI upgrades;
historical random-family MSI and cross-installer transitions require independent migration evidence.

Linux AppImage builds use an app-shell-owned `electron-updater` service. Only a packaged,
writable AppImage with a matching ELF architecture activates it; DEB, RPM and unpacked builds
use the manual release path. The service downloads a complete archive from the published
architecture-specific `latest-linux*.yml` feed, verifies it through the updater library, and
offers an explicit restart action. Ordinary quit does not install an update. The existing
desktop shutdown coordinator closes the gateway and profile owner before replacement and
relaunch. Forge packages the updater cache configuration and includes only AppImage assets in
Linux updater metadata. Download failures expose retry and manual-download actions.

Update notices offer an on-demand release-notes dialog before installation and during background
downloads. The app-shell main process reads the selected tag's `updater.json`, checks its version,
and falls back to the GitHub API for that exact tag when metadata is missing, invalid or contains
the legacy placeholder. The publishing workflow copies the Release body into metadata through
[the metadata generator](../scripts/generate-updater-metadata.mjs). Description retrieval uses a
separate typed app-shell ORPC operation and does not alter installer feeds or update policy.
An open dialog stays attached to its selected release, while cancellable query state is cached
only in renderer memory by tag. The dialog distinguishes empty descriptions from retrieval
failures, provides retry and release/history links, and leaves download and installation available.
Closing details does not dismiss the update notice; manually checking again restores a dismissed
notice for an available update. Editing a published Release body requires resynchronizing its
metadata asset for the preferred source to reflect that correction.

The runtime pins Node 24.22.0, verifies its official download checksum and installs the checked-in
production dependency lock in an isolated directory. The pinned build-only `@vercel/nft` tracer
retains the built core, CLI and worker dependency graph, explicit target-native binaries and licenses.
Tracing is restricted to the staging root and rejects unreviewed missing-dependency warnings.
Node-native rebuilds never target the
workspace's Electron dependency tree. Core, CLI, both diagnostic workers and assets ship outside
the Electron ASAR with their own `node_modules` and a resource manifest. Core startup requires both
worker entries before admitting an owner. Cross-platform or cross-architecture native preparation
requires a matching build host. Source maps from the core/CLI builds are excluded from these resources.

Desktop and standalone core use separate rotating log files and rotation audit files (`app` and
`core` prefixes), preventing both processes from managing the same retention ledger.

Desktop shutdown closes renderer admission and presentation polling, then drains accepted
handlers before detaching. It requests core shutdown only for the exact live process it launched;
external and competing owners stay alive. A launched core is awaited through management closure
and profile lease disappearance. Standalone-core cleanup has a 30-second desktop bound; desktop-embedded cleanup
retains three seconds. A closing management connection is observed again without replaying
shutdown. Windows x64 packaged and MSI-installed runs verify native SQLite, synthetic credentials
through the real OS keyring, both Electron ownership modes and abnormal process recovery. Live
providers and macOS/Linux packaged behavior remain separate release evidence.

## Process ownership

| Area                              | Owner                                                                                 | Responsibilities                                                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Main-process bootstrap            | [src/main.ts](../src/main.ts)                                                         | Electron lifecycle, windows, startup configuration, tray, updates, database initialization, gateway startup and shutdown |
| Standalone core bootstrap         | [src/core/main.ts](../src/core/main.ts)                                               | Explicit Node process startup, persistence and gateway lifecycle, local management endpoint                              |
| Core application RPC              | [src/core/rpc](../src/core/rpc)                                                       | Typed oRPC transport over the private management pipe/socket, safe read projections and gateway lifecycle operations     |
| Profile ownership                 | [src/core/ownership/profile-lease.ts](../src/core/ownership/profile-lease.ts)         | Cross-runtime local endpoint lease and bounded owner identity probe                                                      |
| Node CLI                          | [src/cli/main.ts](../src/cli/main.ts)                                                 | Local service discovery, detached launch, status and graceful stop                                                       |
| Preload bridge                    | [src/preload.ts](../src/preload.ts)                                                   | Minimal context-isolated renderer API and ORPC MessagePort handoff                                                       |
| Renderer bootstrap                | [src/renderer.ts](../src/renderer.ts)                                                 | Renderer observability initialization and React application startup                                                      |
| ORPC composition                  | [src/ipc/router.ts](../src/ipc/router.ts)                                             | Global middleware and composition of feature-owned routers                                                               |
| Desktop-embedded server bootstrap | [src/server/main.ts](../src/server/main.ts)                                           | NestJS/Fastify construction, server lifecycle and transport adapters                                                     |
| Server module composition         | [src/server/app.module.ts](../src/server/app.module.ts)                               | Composition of proxy-gateway server modules                                                                              |
| Application routes                | [src/routes](../src/routes)                                                           | File-based route definitions                                                                                             |
| Router construction               | [src/modules/app-shell/routing/routes.ts](../src/modules/app-shell/routing/routes.ts) | TanStack Router instance and history configuration                                                                       |
| Shared database primitives        | [src/shared/persistence/database](../src/shared/persistence/database)                 | SQLite connection, schema and generic row validation                                                                     |

## Dependency direction

Dependencies should move from presentation and composition toward owned capabilities:

```plaintext
routes/components -> feature hooks/actions -> feature services/repositories
renderer -> preload contract -> IPC/ORPC -> feature handler/service
main bootstrap -> module composition -> feature lifecycle service
feature persistence -> shared database primitives
server bootstrap -> proxy-gateway server module
```

The following reverse dependencies are not allowed:

- `src/shared` must not import a feature module.
- A feature module must not depend on another feature's private implementation merely to reuse a helper.
- Renderer code must not import Electron main-process, database, filesystem, keyring, or server implementation modules.
- Feature behavior must not be implemented in the root ORPC router or server bootstrap.
- Shared infrastructure must not acquire product behavior that has a clear feature owner.

When a capability genuinely has multiple consumers, expose a narrow shared API or move the capability to `src/shared`. Do not move code pre-emptively based on hypothetical reuse.

`pnpm run verify:boundaries` derives a runtime import graph from the current Git worktree and reports violations of these rules. `pnpm run verify:boundaries:enforce` rejects renderer/preload main-process reachability, reverse `shared` dependencies and root IPC imports of feature internals. [src/ipc/router.ts](../src/ipc/router.ts) may compose feature router exports but may not import feature handlers, repositories or services directly.

## Feature ownership

Feature-specific components, hooks, IPC routers, services, persistence and types live under `src/modules/<feature>/`. The current feature owners are:

- `account`: local account snapshots, Antigravity state backup/restore and account UI.
- `antigravity-runtime`: process discovery, startup, switching, client credential storage and runtime patching.
- `app-shell`: window, tray, theme, routing, updates and application-wide UI actions.
- `cloud-account`: cloud authentication, monitoring, quota, import and persistence.
- `config`: application configuration and its IPC/UI surfaces.
- `identity-profile`: identity profile behavior and dialog UI.
- `proxy-gateway`: local HTTP gateway, protocol mapping, model routing and gateway administration.

See the [module documentation index](modules/README.md) for current feature guides and acceptance
procedures grouped by these owners.

Generic UI primitives belong in `src/components/ui`; application-wide composition belongs in `src/components/layout` or `src/components/shared`. A component stays in its feature when its language or behavior depends on that feature, even if it is visually reusable.

## Antigravity process operations

On macOS, the `antigravity-runtime/credentials` module owns the Classic, Agy and pre-2.6 IDE credential
installation sequence: root-level ID-token encoding, native Keychain replacement, three
local mirrors, Keychain and CLI identity confirmation for Agy, and sequential client SQLite injection.
Mac IDE discovery accepts the named executable or the Electron binary inside the default IDE bundle.
Mac startup allows 15 seconds for two stable process observations before the identity check.
The Mac implementation is shared by the Electron and standalone-core owners. Its native
fallback and mirror failures are best effort as detailed in [the security reference](security.md).
Native identity-profile application follows credential installation and cannot make a
successful installation fail. Cloud switching allows twenty seconds for normal close.
For supervised IDE services, post-stop credential reassertion is best effort; failed
replacement confirmation selects one restart without a third credential write. The shared
process adapter still captures and validates the selected installation and running instances.

The `antigravity-runtime` module owns executable discovery, bounded process observation, context capture and operation coordination. Windows and Linux start the selected executable directly with array arguments and detached, ignored stdio; macOS opens the selected application bundle. Windows GUI launches leave `windowsHide` disabled so the application's initial window can appear. WSL selects native Linux observation for an explicitly configured Linux executable, or Windows observation for a mounted Windows executable; absent explicit configuration, existing Windows discovery remains the default. Ordinary startup does not send an OAuth URI. Process observation requires the application name or a configured executable match; mentioning Antigravity in an unrelated editor's arguments does not identify an application process.

Ordinary Windows, Linux and macOS IDE 2.6 account switching synchronizes the captured desktop profile and the embedded Agent's native/file credential sources after confirmed shutdown. Runtime-owned loopback identity confirmation gates cloud-account and local-snapshot finalization after restart. Windows and Linux own pre-write native/file recovery records in private plaintext JSON. Mac IDE uses native Keychain replacement with best-effort credential mirrors, the shared transactional SQLite writer and restart identity gate; its native credentials do not have the Windows/Linux recovery record. Account features own account selection and success metadata. Linux version discovery reads `product.json`'s `ideVersion`, independently of the embedded VS Code package version; Mac uses `Info.plist`. See [credential destinations and recovery](modules/antigravity-runtime/security.md#target-isolation). Managed workspace launch retains its existing destination behavior and does not gain concurrent account isolation from this change.

A GUI switch captures the executable, configured arguments and effective user data directory before closing the app. Executable and directory conflicts fail before closing or writing account data. A missing configured binary can recover from a running binary only in the same canonical installation directory; stopped clients and other installations retain the missing-executable failure. Windows discovery includes both LocalAppData layouts, system and explicit 64-bit roots, IDE naming variants and absolute PATH directories. Without configuration or a running instance, competing discovered installations require explicit selection. Canonical paths identify symlink aliases; a Linux CLI wrapper is equivalent only when the installation layout and product descriptor identify the same installation. Only the necessary user data directory is recovered from a running process. Injection, identity profile updates, version selection and restart receive the same explicit context without later cache or default-directory fallbacks. The `agy` target skips GUI operations.

Native Windows normal close posts `WM_CLOSE` to unowned top-level windows belonging to the verified
client process, including hidden windows. Owned save/confirmation dialogs remain under the client's
control. Ordinary stop confirms exit within its deadline and never forces a refused close. WSL
retains its normal taskkill transport. Account switching explicitly selects a different close
policy: a failed normal close or an expired grace period permits forced cleanup of the captured
Windows client tree, including through WSL. Pending or cancelled save prompts do not prevent
this cleanup, so unsaved work can be lost. Capture and re-observation validate executable paths,
startup timestamps, installation and profile before force; missing identity, failed observations
or replacement main instances abort. Captured descendants remain tracked after reparenting.
Incomplete descendant metadata requires a fresh readable snapshot within the current close
phase's deadline. A captured process with unreadable metadata is not treated as absent. Failed
queries and persistently unreadable descendants still abort without authorizing forced exit.
An observed update installer in the client tree aborts cleanup instead of being terminated with
the client. This reuses the existing snapshot and installer classification.
Forced cleanup has a separate fifteen-second budget and must confirm both captured-tree exit
and absence of target main processes before the restart path writes client credentials or updates
the active account. Native Windows uses `SystemRoot/System32/taskkill.exe`; WSL uses
`/mnt/c/Windows/System32/taskkill.exe`. Both pass `/F /T /PID` as separate arguments.
See the [upgrade guidance](upgrade-guides/next/account-switch-close.md).

Running native IDE instances with supervised workspace AI services use hot switching for cloud accounts and local authentication snapshots. The strict write and recovery failure rules below apply to Windows and Linux; macOS uses the best-effort credential rules described above. An IDE with a machine AI service launched directly by its main process (the IDE subclient without LSP enabled) uses a full restart: that service has no automatic exit recovery, and restarting a workspace service with the same executable cannot restore its endpoint. Preflight selects the normal close/write/start flow before account writes or service termination. No extension, version blacklist or operating-system blacklist is used. The captured IDE is closed, the account is written, and one launch is confirmed without retrying an uncertain launch. The runtime revalidates the captured main processes, writes the identity profile and credentials, terminates only dedicated AI `language_server` descendants through Node's native process API, and reasserts credentials after termination. It allows five seconds for service exit and fifteen seconds for replacements. Confirmation requires every captured service to disappear, a replacement of each executable to appear, and the original main-process identities and profile context to remain unchanged. Idle services can retire without restoring the previous instance count. A query reaching the recovery deadline reports unconfirmed recovery; an earlier query failure aborts. Successful hot switching leaves the main window, terminals and other language services running. AI requests already in progress may be interrupted by the service restart. Service recovery failure uses one full restart after revalidating the main window; an observed user-closed or replaced main process aborts without reopening it. Failed writes or uncertain process queries report partial completion without updating success metadata. Process replacement confirms service lifecycle, not the account displayed in the official UI or readiness of an AI request. Classic, stopped IDE instances, and WSL observation of Windows applications retain the restart path. The operation remains `switching` throughout hot switching and any fallback.

One launch command is followed by process confirmation with a fifteen-second deadline for Windows clients (including WSL control), or six seconds for native Linux/macOS clients. A matching main-process identity must remain present across successful observations for at least one second; disappearing processes, replacement identities and inconclusive probes reset confirmation. This establishes sustained process presence, not window visibility or signed-in account identity. Native process queries use the published read-only `@draculabo/sysinfo-process-enhanced` dependency. Its worker snapshots preserve argv boundaries on Windows, Linux and macOS. The library owns independent caller deadlines and merges overlapping native scans; the Manager adapter validates returned metadata and its consumers select application processes. pnpm installs the matching prebuilt platform package, and Forge's AutoUnpackNatives plugin unpacks its `.node` binary. Ordinary native status observation is capped at one second; startup confirmation and native shutdown observation use the remaining operation budget. Expired results are discarded, including startup snapshots delivered after the selected startup deadline; the OS refresh itself cannot be forcibly interrupted. Only WSL observation of Windows applications retains a bounded PowerShell/CIM bridge. Ordinary WSL Windows status probes allow 4.5 seconds; startup probes receive the remaining confirmation budget. The deadline starts after dispatch; preflight discovery and the renderer's next status refresh add to the visible operation time. Failure reports startup as unconfirmed and never dispatches a second launch. When account data has already been updated, the error explicitly reports partial completion; it does not roll back or report a successful account switch.

Windows update installers are excluded from client discovery and exit confirmation. On native Windows, a running installer for the selected target blocks switch-context preparation. Classic and IDE installers are checked separately. Dispatch reuses the captured launch context without a second installer scan after normal close. Manager does not close installers or retry installation; users finish or resolve a detected client update before retrying.

Native Windows launch-context preparation shares a five-second observation budget between its
updater check and client snapshot. This allows the existing partial-metadata retry to obtain a
fresh readable snapshot during client exit. Persistent unreadability and budget exhaustion still
abort before account writes. Ordinary status queries retain their one-second budget; this does
not consume the subsequent startup-confirmation budget.

Product-version caches fingerprint only the installation metadata read on the current platform:
the executable on Windows, the executable and bundle plist on macOS, and the executable and
package metadata on Linux. Windows version probes do not inspect another application's ASAR
archive, because Electron's archive filesystem can retain a handle that blocks client updates.

The main process reserves the selected target before switch preflight. A global switch owner protects credentials and CLI files shared by targets; another switch reports busy immediately and is never queued. Concurrent starts for one target share the operation; manual start/stop during a reserved switch reports busy immediately. Classic and IDE have independent process-operation state. Internal close/restart runs under the switch reservation, which lasts through startup confirmation. Switch-status diagnostics expose the active owner without queue fields. The feature-owned `proc.getOperation` endpoint exposes only `idle`, `starting`, `stopping` and `switching`. The renderer uses it with local mutation state to disable controls, display loading and surface errors.

Process discovery and runtime observation share helper-role filtering before configured or captured path matching. Engine markers `--standalone`, `--subclient_type` and `--override_ide_name`, and IPC markers `--clientProcessId`, `--node-ipc` and `--useNodeIpc`, cannot identify a main process; separated and equals forms are recognized without substring matching ordinary argument values. Native Windows observation also walks the full snapshot's parent chain through utility hosts to exclude same-executable descendants without known helper arguments. A parent started after its child cannot establish ancestry. Independent roots, different executable paths and explicit user-data-directory instances remain visible to conflict checks. WSL's validated CIM snapshot includes creation timestamps for switch-only forced cleanup. Ordinary stop and account-switch force policy are distinct as described above. Hot-switch fallback may already have written credentials and retains its partial-completion error. Switch timing traces distinguish an unconfirmed exit from other close failures.

Native observation requires readable executable and argument metadata for visible target candidates. An exiting process can briefly retain its name while losing that metadata. Observation retries only this partial-snapshot condition within its existing query deadline and requires a fresh complete snapshot; it never interprets the unreadable row as absence. Persistent unreadability, enumeration errors and deadline expiry remain explicit probe failures.

Native Linux shutdown captures descendants of the verified main processes before sending `SIGTERM` to those main processes. Initial claim and subsequent snapshots compare executable paths and startup timestamps before signalling a captured PID. It allows two seconds for graceful shutdown, then sends `SIGKILL` to captured survivors from leaves upward. Reparented descendants remain tracked; unrelated processes with similar names are excluded. Shutdown succeeds only when the captured tree disappears and a fresh target query confirms no main process remains within the operation deadline.

## Client account storage

Internal Cloud Code generation defaults to Daily, then Sandbox. Explicit
`PROXY_INTERNAL_BASE_URLS` or `ANTIGRAVITY_INTERNAL_BASE_URLS` values retain their normalized,
deduplicated order, limited to eight HTTP(S) candidates and 8 KiB without URL credentials,
query, fragment or control characters. Invalid routing fails before explicit cache creation
and physical generation, without account rotation or penalty. Blank selected overrides keep
the defaults; the primary variable takes precedence when present. A request's cache/session
recovery retains its validated candidate list. Endpoint failover preserves the account and
request; HTTP 429/499 do not grant regional retries. Account rotation remains with its owner.

Both cloud switches and local snapshot restores use the runtime-owned prepared account writer. Preparation validates a detached credential copy, captures one destination, and checks existing SQLite state before closing the application or updating account state. Reassertion during hot switching reuses that writer. Ordinary Windows and Linux IDE 2.6.0 and later switches synchronize SQLite UnifiedStateSync, the shared `gemini:antigravity` system credential and the standalone fallback, then require a full restart and Agent account confirmation. Older IDEs and IDEs on other platforms retain their platform-specific routing. Linux workspace provisioning retains SQLite. Classic version 2 and later write system credentials, while earlier Classic versions write SQLite UnifiedStateSync. If Classic's version is unavailable, the resolved installation's existing database selects SQLite; otherwise it selects system credentials. If Windows or Linux IDE version detection fails, switching retains SQLite.

CLI switches operate in the current operating-system environment. Windows switches synchronize the
CLI files and confirm the shared Windows credential. Linux uses the CLI files, and macOS uses its
Keychain adapter. See [runtime credential storage](modules/antigravity-runtime/security.md) for
the Windows read order and how existing sessions can affect subsequent sign-ins.

SQLite writes run in one transaction, preserve unrelated OAuth topic rows, replace OAuth and minimal user identity, write or clear the account's enterprise project, and remove obsolete jetski and cached authentication state. Missing project data clears the previous account's project. New installations initialize the database; damaged existing databases fail preflight. Each prepared writer takes one online recovery backup before its first write, including WAL changes, at `state.vscdb.account-switch.backup`. It never injects into the client's `.backup` database. Primary-store write/readback failure reports failure even when a backup exists. Credential-store writes also require matching token readback; explicit CLI switches require local session confirmation and propagate required OAuth file failures. Windows reads and writes the exact generic credential target `gemini:antigravity` through `CredReadW` and `CredWriteW`, using the existing Koffi dependency. Credential reads never construct or replace an entry. Keytar uses a different `service/account` target and cannot implement this contract. Local vault calls and `GetLastError` run on the same thread; returned native allocations are freed after decoding. Snapshot capture and local discovery await credential reads.

Local account files retain the version `1.0` snapshot envelope and normalize historical jetski tokens into the same write contract. New files store plaintext JSON using atomic private-file replacement, so accounts can move between machines without transferring a Manager key. Local-account listing migrates registered historical encrypted snapshots with their original key; successful selected reads also migrate. Migration verifies retained ciphertext and plaintext backup files before replacing the active snapshot. The local-account owner serializes listing with writes because migration can replace files. Decryption/schema/backup/replacement failure preserves the original file; listing logs failures and continues. External credential discovery remains read-only. New captures do not initialize encryption. Native credential snapshots encode tokens into the existing UnifiedStateSync snapshot fields. Snapshot validation and any historical decryption precede shutdown; no current account state supplies missing snapshot credentials or project data.

Windows version discovery reads the executable's PE resource through asynchronous Koffi calls to `version.dll`. Other platforms read installation metadata; macOS binary plists use a bounded `plutil` query. Discovery never starts the application. Version results are cached by executable and metadata file identity; overlapping probes share work, callers have a 2.5-second deadline, and a timed-out native probe retains its slot until completion. Synchronous request construction reads only an already populated cache.

## IPC and validation

Feature modules own their routers and schemas. [src/ipc/router.ts](../src/ipc/router.ts) composes those routers and applies global error handling; it must not become a second service layer.

Validate data at runtime boundaries: IPC/ORPC inputs, persisted data, configuration, external HTTP responses before trusted use, process or worker messages, and filesystem content. Same-process values already constrained by precise TypeScript types do not need duplicate validation.

Errors crossing into the renderer must preserve actionable public information without exposing credentials, raw authorization values, or unnecessary internal state. Feature services own domain error meaning; the global router owns transport-safe conversion.

## Desktop-embedded proxy gateway

The proxy page's service control shows an account-risk notice before the first manual start. Only explicit confirmation records the versioned acknowledgement in the renderer profile's local storage and dispatches startup; dismissing the dialog does neither. Later manual starts reuse that acknowledgement, while stop remains available without it. If preference storage is unavailable, confirmation applies to the mounted control and the notice reappears after remounting. Pending start/stop operations disable the control and display loading. This UI notice does not change gateway IPC contracts or application auto-start behavior.

The Electron main process starts and stops the NestJS/Fastify gateway through [src/server/main.ts](../src/server/main.ts). Protocol controllers, mappers, routing, quotas, retries, streaming state and provider adapters belong under `src/server/gateway` or another proxy-gateway-owned directory.

The [built-in coding-tool catalog](../src/modules/proxy-gateway/connection-profiles/builtin-coding-tools.ts)
supplies tool cards, connection profile constraints and the list of client-scoped Chat entry points.
Fastify resolves those entry points to the existing model discovery and Chat Completions controllers
before routing. Traffic audit records the scope as caller-supplied attribution. Request guards,
protocol mapping and upstream account selection remain on the standard execution path. See
[coding tool configuration](modules/proxy-gateway/agent-tools.md).

Audit and thought management query/path parameters use their existing Zod schemas
through the gateway's [Zod parameter Pipe](../src/server/gateway/common/zod-schema.pipe.ts).
Validation preserves coercion, defaults and bad-request envelopes. Body chunk
requests validate the path UUID before reporting query errors.

Batch, ordinary Files, OpenAI Uploads and legacy Anthropic completion handlers declare their existing dialect error mapper
through [ProtocolErrors](../src/server/gateway/common/protocol-errors.decorator.ts).
Its Interceptor maps handler failures into HTTP exceptions; guard authentication
failures keep their existing handling. Ordinary methods return protocol objects,
with POST success explicitly set to 200. Anthropic JSONL results keep manual
response handling, as do Files content downloads. Files upload annotations retain
upload-only error normalization; Uploads normalizes only multipart part errors.
The shared `/v1/files` entry selects its error
dialect from each request. Anthropic beta checks and multipart/raw-media parsing
remain explicit in the Files controllers. Gemini model-entry batch submission
keeps its existing adapter. Retry, account leases, cancellation and cleanup remain
in their owning execution paths.

Gemini model list/detail entries return their existing objects, including HTTP 200 fallback
metadata for unknown models.

Stored Responses read/delete handlers return their existing protocol objects and
use Nest's not-found exception with the OpenAI error body for missing records.
Unexpected store failures retain the framework's error handling. Response
generation, continuation and durable storage remain service-owned.

Thought management mutations declare their existing success-only administrative
audit through [AuditAdminOperation](../src/server/gateway/modules/observability/admin-operation-audit.decorator.ts).
Each single-result handler finishes its mutation before the Interceptor records
the operation and its affected count. Validation, authentication and mutation
failures do not generate a successful audit event; recorder failures still
propagate. Audit-store mutations retain their service-owned auditing, and client
thinking endpoints retain explicit recording of counts absent from their response.

The Anthropic mapper's system-instruction normalization removes complete Claude Code billing
metadata lines before constructing the upstream request. This also applies to OpenAI requests
that use the same normalization path. Fenced and inline code, user/tool messages, tool definitions
and thinking signatures are preserved. Native Gemini entry points are outside this filter.
The [billing metadata Agent Note](../.agents/notes/implemented/bug-fix/2026-10-04-claude-code-billing-metadata.md)
records the paired live-provider evidence and the deliberately narrow scope.

Explicit HTTP 400 upstream errors naming an invalid thought signature, its field path, or an
invalid signature in a thinking block invoke the existing single recovery attempt before any
client stream event. The classifier also handles provider errors nested as JSON text inside a
Google error message. Recovery retains the account and physical model; other signature errors
and non-400 responses do not qualify. The
[signature recognition Agent Note](../.agents/notes/implemented/bug-fix/2026-10-04-thinking-block-signature-error.md)
records the live failure and the scope of this recognition change.
Recovery removes echoed tool signatures and skips persisted thought replay for that attempt,
including non-stream generation's stream fallback. This prevents the transport from restoring
the just-rejected history. Normal generation retains replay, and persisted thought records are
kept for diagnosis.

Protocol-facing behavior is a compatibility surface. Changes to request mapping, streaming event order, tool calls, usage accounting, error responses, model selection or durable response state require the focused tests listed in [testing.md](testing.md) and may require an Agent Note.

The [proxy compatibility reference](./modules/proxy-gateway/compatibility.md) describes current Responses history, reasoning, tool configuration and explicit-cache contracts.

## Persistence and credentials

Claude Code and Codex configuration use the proxy-gateway-owned
[tool service](../src/modules/proxy-gateway/agent-tools/agent-tools.service.ts), selected alongside
OpenCode in desktop-embedded or standalone-core mode. Typed RPC exposes bounded status,
connection-only previews and recovery operations; only the selected owner reads files and
connection keys. CLI commands live under `src/cli`. Both shutdown paths close tool admission and
drain admitted work before closing configuration mutation admission, since Codex setup can add
a review route. See the [agent-tools reference](./modules/proxy-gateway/agent-tools.md) for file ownership
and recovery behavior.

Shared SQLite connection and schema utilities live under `src/shared/persistence/database`. Feature-specific repositories and codecs remain with their feature. Persisted rows are untrusted when read and must be narrowed through the owning schema or codec.

Production repositories use Drizzle for row reads and writes. SQLite schema initializers apply
bundled migration assets through Drizzle at the owning database boundary. Multi-statement assets
use Drizzle statement breakpoints and execute inside the owner's transaction.
The SQLite driver handles engine operations such as PRAGMAs, backup, and vacuum.

Workspace reads and writes `workspace_profiles` through
[`WorkspaceProfileRepo`](../src/modules/workspace/persistence/workspace-profile-repo.ts) using the
Drizzle query builder. The Workspace initializer applies
[Drizzle Kit migration output](../src/modules/workspace/persistence/migrations/) in a Drizzle
transaction when it finds that the table, launch timestamp column, or indexes are missing.
Workspace and Cloud Account use the same `cloud_accounts.db` file. Each feature initializes its
own tables through the shared SQLite connection utilities.

Repositories use Drizzle table definitions and query builders. Workers that read large
payloads stream the rows from a Drizzle-built query through the SQLite driver, so they
can stop at the caller's byte limit. The driver also owns connection settings and database
maintenance. See the [persistence instructions](../src/shared/persistence/AGENTS.md#database-safety).

Cloud-account OAuth tokens are stored in the user's local SQLite database as plaintext JSON. Other credentials retain their owning keyring or encrypted-storage policy. Schema, on-disk payload and credential-location changes are high-risk decisions governed by [security.md](security.md).

## Routing and generated files

Route source files live in `src/routes`. TanStack Router generates `src/routeTree.gen.ts`; never edit that file manually. Application router construction remains in `src/modules/app-shell/routing/routes.ts` so route generation and runtime history configuration have separate owners.

## Where new behavior goes

| Goal                                          | Location                                                               |
| --------------------------------------------- | ---------------------------------------------------------------------- |
| Add feature UI or behavior                    | Owning `src/modules/<feature>` subtree                                 |
| Add a renderer-to-main operation              | Feature IPC schema/router plus typed renderer client usage             |
| Add a gateway endpoint or protocol behavior   | `src/server/gateway` and the owning protocol module                    |
| Add feature persistence                       | Owning feature repository using shared database primitives             |
| Add reusable database infrastructure          | `src/shared/persistence/database`                                      |
| Add a generic UI primitive                    | `src/components/ui`                                                    |
| Add application shell behavior                | `src/modules/app-shell`                                                |
| Add a route                                   | `src/routes`; regenerate the route tree through the existing toolchain |
| Change a cross-cutting architectural decision | Agent Note plus updates to this document and affected contracts        |
