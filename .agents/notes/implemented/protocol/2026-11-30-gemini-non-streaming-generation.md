# Agent Note: Gemini non-streaming generation compatibility

Status: implemented

## Problem

Gemini clients can address non-streaming generation with a bare model path and send a wrapped
request body. The gateway rejected the path and passed missing contents into generation internals.
The successful JSON response also needs a stable first-candidate shape and route diagnostics.

## Decision

The HTTP adapter owns the generation alias, unwraps the body before file expansion, and reports
missing contents as an invalid request. Gateway user tokens use the same model gate and read the
requested output limit from the effective body. The response mapper selects the first candidate after generation so
usage accounting still sees the complete result. Route headers use the successful account and
actual upstream model. The existing request session owns both session headers.

## Alternatives considered

- Moving response truncation into the upstream collector would affect other consumers and can
  discard provider work before usage accounting.
- Forwarding a body without contents would spend an upstream request on invalid input and make
  the client error depend on the provider path and account state.

## Consequences

The compatibility contract affects the Gemini HTTP JSON response. It requires no persistence
changes and shares the existing authentication, request accounting, and audit redaction rules.
See the [compatibility reference](../../../../docs/modules/proxy-gateway/compatibility.md#gemini-non-streaming-generation).

## Verification

The production ingress integration covers the alias, wrapped and invalid inputs, the first query
credential, and the response selected from multiple upstream candidates. A live provider request
checks the successful wire response and route diagnostics independently.
