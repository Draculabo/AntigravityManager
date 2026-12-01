# Agent Note: Responses WebSocket credentials and generation controls

Status: implemented

## Problem

The upgrade required a header credential, and requests on the socket dropped candidate count,
stop sequences and the top-level reasoning effort aliases.

## Decision

Select a query key at the exact Responses upgrade route using the shared credential precedence.
Move the selected value into the existing header path and remove all recognized `key`
parameters from the upgrade URL before authentication or capture. Normalize generation controls
during frame admission and reserve output tokens per requested candidate.

## Alternatives considered

Reading the URL in the guard would create a second source for tenant identity and audit.
Mapping generation controls at the provider call would leave socket admission and token
reservations with a different view of the request.

## Consequences

The same credential identifies the same session on HTTP and WebSocket. Scoped credentials
retain their per-frame authorization checks. Responses keeps its existing primary candidate
projection, including the final upstream usage.

## Verification

Loopback tests cover query credentials, header precedence, repeated keys, the sanitized URL,
continuation identity, generation controls, candidate reservations and token rotation.

On November 29, 2026, the rebuilt gateway accepted a query-authenticated upgrade with HTTP
101. Google denied generation for the selected live account. The loopback generation fixture
verifies the upstream request fields independently of account availability.
