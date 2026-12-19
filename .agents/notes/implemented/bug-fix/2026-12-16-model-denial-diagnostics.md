# Agent Note: Model denial diagnostics during account selection

Status: implemented

## Problem

A request with cached model denials for every eligible account reported that all
accounts were unhealthy. This directed users toward account recovery even when
another model could succeed.

## Decision

After initial selection fails, preserve the upstream 429 decision first. For the
remaining 503 case, report a model denial only when the admitted pool is nonempty
and each resolved physical route has an active model capability denial.

## Alternatives considered

An empty quota catalog is insufficient evidence. Replaying provider errors could
disclose account details. Changing the HTTP status would affect client retry policy.

## Consequences

The error text changes for confirmed model denials. The code and retry timing stay
unchanged. No account identifiers or provider messages are included.

## Verification

[Routing tests](../../../../src/tests/unit/adaptive-routing.test.ts) exercise the
production lease, an eligible peer, a missing target, a cooldown and explicit denials.
The model call uses a synthetic upstream.
