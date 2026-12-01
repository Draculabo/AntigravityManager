# Agent Note: Retire Anthropic Text Completions

Status: implemented

## Problem

The legacy text-completion adapter provided a separate public request and response contract
over the Messages execution path. Its error mapping could also obscure account availability
errors.

## Decision

Remove the legacy controller, protocol conversion, and route-specific admission. Keep Anthropic
generation on the Messages API, which is the existing execution path. Clients on the retired
route receive the gateway's standard route-not-found response.

## Alternatives considered

An HTTP redirect would leave clients sending a text prompt and parsing a legacy completion
object. Retaining a translation layer would keep two public response and error contracts.

## Consequences

Clients must move to Messages as described in the
[upgrade guide](../../../../docs/upgrade-guides/next/anthropic-messages.md). The change creates no
new persistent data or configuration.

## Verification

The [gateway endpoint census](../../../../src/tests/unit/gateway-endpoint-coverage.test.ts)
checks the retired path through the application router and still exercises the neighboring
Messages and OpenAI Completions routes.
