# Gateway user tokens

Gateway user tokens are downstream credentials for clients that call the local API Proxy. They are
separate from the configured gateway API key and from upstream provider credentials.

## Management

Open **API Proxy → User tokens** and create a named token. The full secret is returned only by create and
rotate, so copy it before closing the dialog. Lists and updates contain the token ID and final four
characters only. A token can be edited, disabled, enabled, renewed by changing its expiry, or
rotated. Rotation keeps its ID, policy and usage history while invalidating the previous secret.

Only the name is required to issue a token. The optional settings show each policy's current value
while collapsed. Open the section you need to set an expiry, select models, add network rules, or cap
requests and token usage. The expiry picker offers seven-day, 30-day, and custom expiration.

Set a primary API key under **Gateway settings** before issuing or re-enabling a token. Disabling
a token remains available when the primary key is unavailable.

Open **Call examples** on the **User tokens** page for cURL and Python examples. Choose a protocol
and model, then replace `YOUR_USER_TOKEN` in the copied example with an issued user token.

## Request policy

The model picker restricts exact public IDs. Optional allow and deny lists
accept up to 16 comma-separated patterns each. Matching is case-sensitive
over the whole ID. `*` matches any sequence and `?` matches a single character.
For example, allow `team-*` and deny `team-private-*` to cover new public team
models while excluding the private family. When exact IDs are selected, allow
patterns can only narrow that list. Deny takes precedence. The gateway also
checks deny patterns against resolved generation targets, so a public alias
can be visible but unavailable for an account with a denied physical target.

An update that omits `modelRules` preserves the previous patterns. Send
`modelRules: null` or clear both pattern inputs to remove them. Clearing
patterns preserves the exact selections. Read the
[downgrade guidance](../../upgrade-guides/next/gateway-model-rules.md)
before switching owners.

The token policy can restrict model IDs, client IP addresses or CIDR ranges, requests per minute,
and a daily or lifetime token budget. Model discovery uses the same allowlist as generation. A
request for a hidden or disallowed model is rejected before an upstream account is contacted.
Count-token requests consume request-rate capacity without consuming the generation token budget.
Budget exhaustion is rejected before upstream dispatch with `429` and `Retry-After` when a reset is
known.

User tokens are accepted on the supported OpenAI, Anthropic and Gemini model routes and the
Responses WebSocket. Administrative, audit, Thought Store, file, batch and internal passthrough
routes remain outside this credential scope. Account-steering headers and local file references are
not accepted for a user-token request.

The token creation API can bind a new credential to one account using `accountId`.
These credentials are accepted on native Gemini model routes, including generation and
token counting. When the bound account is unavailable, generation and token counting
stop without contacting another account. Token updates and rotation retain the binding.

## Cached quota summary

GET `/v1/quota` requires an explicit gateway API key or an active user token even when
local generation allows anonymous access. Account-bound tokens may read only their own
account. Model filters and account routing restrictions apply to physical model IDs.
The response has `object: "quota"` and a `models` array. Each entry contains `id`,
`remaining_percent` (rounded mean across visible cached observations) and
`reset_time` (earliest known ISO timestamp or null). It does not contain account
identifiers. Missing observations are omitted. Quotas may be stale and do not prove
generation access. Reading this endpoint never leases a token or refreshes quota.

## Usage and retention

The token ledger records requests, failures, input and output tokens, incomplete attempts, and
budget reservations independently of Traffic Monitor retention. Physical upstream attempts settle
once with reported usage. An interrupted attempt is charged conservatively from its reservation.
**View requests** opens the model requests list with the token's current name selected. The same
filter field accepts a name, the last four characters, or the full current token. Paste a full token
to look up and apply an exact match immediately.
Traffic Monitor stores and filters by the stable token ID, so renaming or rotating a token preserves
historical attribution. After rotation, search by name or use the current value to include older
requests for that token.

The token ledger is stored in the profile's private proxy state directory. Secrets are stored as
one-way hashes. Existing Traffic Monitor databases migrate additively to retain the token ID on
request rows.
