# Agent Note: Chat Completions generation controls

Status: implemented

## Problem

Chat requests skipped supported generation controls. The streaming path could also label separate candidate frames with the same choice index and finish when the first candidate completed.

## Decision

Normalize the wire aliases at Chat ingress and use the resolved model to decide whether to forward stop sequences. Key streamed candidate state by upstream index and complete multi-candidate streams after all observed candidates terminate and the upstream closes. Estimate scoped-key output reservations per requested candidate.

## Alternatives considered

Generating each candidate in its own request would duplicate input and change upstream usage. Ending after exactly the requested count would treat a valid reduction in candidate count as an interruption and could drop the usage trailer.

## Consequences

JSON and streaming fallbacks retain candidate identity. The gateway forwards supported counts and reflects what the selected upstream model returns.

## Verification

The gateway HTTP integration covers request mapping, effort routing, interleaved SSE, and the unary and streaming fallbacks. The scoped-key wire test covers token-budget admission with multiple candidates.

On November 29, 2026, the rebuilt gateway returned HTTP 200 for single-candidate JSON and SSE
requests to `gemini-3.8-flash-high`. Google returned HTTP 400 for both multi-candidate requests
because the model had multiple candidates disabled. Multi-candidate output is verified by
the gateway integration tests.
