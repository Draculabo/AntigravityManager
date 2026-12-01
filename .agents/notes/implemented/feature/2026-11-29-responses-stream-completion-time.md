# Agent Note: Responses stream completion time

Status: implemented

## Problem

Successful Responses streams omitted the completion timestamp from their terminal event.

## Decision

Set the timestamp in the shared stream mapper when it finalizes a successful response. Use
Unix seconds so HTTP SSE and WebSocket clients receive the same value format.

## Alternatives considered

A transport-layer timestamp would measure delivery after any pending output, and each
transport would need to implement the field independently.

## Consequences

The completion event records when the gateway finalizes a successful response. Recovery and
continuation still use the response ID.

## Verification

The loopback HTTP test asserts that the terminal event includes an integer timestamp within
the request window.
