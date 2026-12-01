# Upgrade guide: Gemini non-streaming generation returns one candidate

Target version: next

## Affected users

The JSON response from `POST /v1beta/models/{model}:generateContent` includes at most one
candidate, even when the upstream returns more. Its usage metadata can still include work
performed for all candidates that the provider generated.

## Required action

Read `candidates[0]` when present. Clients that need several independent non-streaming results
can request them in separate calls.

## Data and recovery

The HTTP response change requires no migration of accounts, settings, or request history.

## Downgrade

Earlier builds can return multiple candidates in one non-streaming response.

## Verification

When the upstream returns multiple candidates, verify that the gateway returns the first
candidate at index `0` and retains usage metadata. Use the
[compatibility reference](../../modules/proxy-gateway/compatibility.md#gemini-non-streaming-generation)
for the accepted request paths and response headers.
