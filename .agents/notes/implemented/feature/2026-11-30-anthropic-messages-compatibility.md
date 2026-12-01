# Agent Note: Anthropic Messages request compatibility

Status: implemented

## Problem

Malformed Messages bodies could reach model execution and produce HTTP 500. Clients also
use multiple spellings for output limits and thinking settings. The native Messages mapper
sent gateway-selected stop markers that could end a generation early.

## Decision

Validate the HTTP envelope before model admission, resolve file handles through the existing
ownership checks, and normalize the supported options before entering Anthropic generation.
Use the existing model and image configuration logic to produce the upstream request. Carry
the chosen model IDs in request-local context so JSON and SSE can use the same response
header writer.

## Alternatives considered

Accepting aliases inside the shared model builder would extend a public HTTP convention into
batch and internal calls. Reading the model headers from the incoming body would lose the
effective upstream model after account-specific resolution or recovery.

## Consequences

HTTP Messages no longer transmits implicit stop markers or client-supplied `stop_sequences`.
Legacy and internal callers retain their existing request mapping. The existing authenticated
account-email response value also has the compatibility header spelling on Messages responses.

## Verification

The HTTP fallback integration suite checks malformed request envelopes. The Anthropic request-path
suite checks output limit and thinking aliases, image options and omission of stop sequences. The
[compatibility reference](../../../../docs/modules/proxy-gateway/compatibility.md#anthropic-messages-requests)
describes the resulting public contract.

A Windows standalone build with an isolated profile and an active Google account returned HTTP 400
for a missing model, a malformed `messages` field and duplicate output-limit aliases. It returned
HTTP 200 for text, a forced tool call, SSE through `message_stop` and image generation, with all
three compatibility headers on the successful responses.
