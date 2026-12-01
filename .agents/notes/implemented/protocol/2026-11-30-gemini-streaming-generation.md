# Agent Note: Gemini streaming generation compatibility

Status: implemented

## Problem

The stream action accepted a narrower request shape than JSON generation and exposed less
routing context. A transport interruption could preserve partial output without identifying
the connection failure in the terminal candidate.

## Decision

Both actions share request validation, credential selection and token admission. The stream
publishes diagnostics for the opened upstream and requests unbuffered delivery. A recoverable
connection error contributes redacted transport details to the existing interruption frame.

## Alternatives considered

- Repeating envelope parsing in the stream service would leave file expansion and admission
  operating on different bodies.
- Publishing the original error object would expose transport internals and could disclose credentials.

## Consequences

Stream consumers can distinguish recovered partial output from a normal completion without
reinterpreting the finish reason. See the
[streaming compatibility reference](../../../../docs/modules/proxy-gateway/compatibility.md#gemini-streaming-generation).

## Verification

The gateway HTTP integration exercises wrapped and invalid bodies and query credential order.
The socket integration distinguishes interrupted output on disconnect from early EOF.
