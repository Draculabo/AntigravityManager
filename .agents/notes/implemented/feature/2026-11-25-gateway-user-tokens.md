# Agent Note: Gateway user-token ownership and accounting

Status: implemented

Downstream gateway credentials are managed by the proxy-gateway feature.

## Problem

The gateway had one configured API key and an optional OpenCode credential. Clients could not get
separate revocable identities or per-client model and usage policy. Traffic Monitor retention could
not own a durable quota ledger.

## Decision

Optional model patterns narrow the exact public ID selection. A deny match
wins over an allow match and applies again to resolved generation targets.
Applying the allow list to physical IDs would reject an existing alias whose
provider ID is private. Treat an omitted rule field as unchanged on update
so editing unrelated settings cannot silently remove the restriction.
An explicit clear removes the optional field from durable settings.

Gateway user tokens use a feature-owned SQLite ledger under the private proxy state directory. The
ledger stores a SHA-256 credential digest, stable token ID, generation counter, settings, request
rate state, reservations and aggregate usage. Create and rotate return the raw secret once. Proxy
authentication resolves the token before model routing and binds its stable ID to the request.
Drizzle queries use the original version 1 tables. The bootstrap SQL retains the same schema, and
existing ledgers open without a migration. Admission and settlement keep their immediate transactions.

The supported model routes share one policy context for model discovery, direct generation,
Responses continuation, file-reference expansion and physical upstream attempts. Administrative and
diagnostic routes keep their existing credentials. A token may restrict models, CIDRs, request rate
and daily or lifetime token budget. Reservations are checked in a transaction. A reservation larger
than the remaining budget is rejected. Physical attempt usage settles once, and unknown interrupted
attempts consume their reserved amount conservatively.

Traffic Monitor stores the stable token ID in its existing request database. The additive schema
change is version 8. Existing rows remain readable and token rows are independent of audit cleanup.
Desktop and standalone-core management use the existing owner-selection and private RPC contracts.
Traffic Monitor resolves the current display name from that owner. Its URL carries only the stable
token ID. The shared search field intercepts a pasted full token before insertion and hashes it in
the renderer. Exact lookup clears the field and sends only the digest through the unaudited
user-token management namespace. Matching the current digest lets rotation revoke the previous
value without interrupting attribution.

## Alternatives considered

- Reusing the configured API key would prevent per-client revocation and attribution.
- Storing raw secrets would make a profile backup a credential dump. The ledger stores only digests.
- Counting only retained audit rows would let retention erase quota state. The feature ledger owns
  reservations and counters separately.
- Allowing user tokens through every `ProxyGuard` route would grant access to administrative and
  internal surfaces. The route allowlist keeps those boundaries explicit.

## Consequences

The proxy must keep the user-token ledger available while requests are admitted and settled. The
ledger's fixed UTC daily window is independent of local display time. Existing open mode becomes
authenticated once user tokens exist, even when all current tokens are disabled, so disabling a key
cannot silently reopen the gateway.

## Verification

- `src/tests/unit/gateway-user-token-store.test.ts` covers lifecycle, rate and budget admission,
  oversized reservations, rotation, partial usage and restart recovery.
- `src/tests/unit/gateway-user-token-wire.test.ts` covers HTTP authentication, CIDR boundaries,
  route scope, compressed requests, quota rejection and Responses WebSocket revalidation.
- `src/tests/unit/gateway-user-token-model-policy.test.ts` covers model discovery and generation
  policy across OpenAI, Anthropic and Gemini, including Responses continuation and file references.
- `src/tests/unit/gateway-user-token-owner.test.ts` and
  `src/tests/unit/gateway-user-tokens-ui.test.tsx` cover owner transport, one-time secret delivery
  and redacted UI state.
- `src/tests/performance/gateway-user-tokens-workspace.spec.mts` exercises the model request
  handoff, name and suffix search, and matching and clearing a full-token filter in Electron.
- The audit schema migration adds `token_id` and preserves existing database rows.
