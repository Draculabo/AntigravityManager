# Upgrade guide: Handle stop markers in Anthropic Messages clients

Target version: next

## Affected users

This applies to clients that relied on the gateway's implicit stop markers or sent
`stop_sequences` with `metadata.source` set to `openai` to `POST /v1/messages`.

## Required action

Remove `stop_sequences` from new Messages requests. If the client needs to stop displaying
text at a known marker, handle the marker in the client and apply a suitable `max_tokens`
limit to bound provider output. Client-side truncation does not stop upstream generation.

## Data and recovery

Existing profiles, conversations and retained traffic require no migration. A client can
resume displaying full responses by disabling its local truncation.

## Downgrade

Older builds read the same stored data. They restore the earlier implicit markers and can
still use the original request field with that metadata value.

## Verification

Send a request that contains `stop_sequences` and inspect the gateway's outgoing generation
configuration. It omits `stopSequences`. See the
[Anthropic Messages reference](../../modules/proxy-gateway/compatibility.md#anthropic-messages-requests).
