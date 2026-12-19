# Agent Note: Model access and generation limits

Status: implemented

## Problem

Account ranking alone can send a request to an unintended account during
failover. User-level limits cannot bound concurrent sends through a shared
upstream account. Large bodies can consume the first-output budget in transit.

## Decision

Keep account restrictions and model bindings together in the proxy snapshot.
Check requested and resolved model IDs before admitting a lease. Resolve
priority among eligible candidates. A missing exclusive target stays blocked
until a configuration edit. Account exports do not include deployment rules.

Count generation reservations per gateway and upstream account. Return unused
reservations and transfer stream ownership until completion or cancellation.
Use the same minimum upload speed calculation in the settings preview and
transport. The request deadline remains authoritative.

## Alternatives considered

Deleting bindings with accounts can silently open an exclusive route. Client
token counters cannot distinguish shared upstream capacity. A longer fixed
first-output timeout also delays detection of stalled small requests.

## Consequences

Absent rules and zero text limits preserve existing deployments. Removing a
binding explicitly reopens fallback. Older binaries do not enforce these
settings. Stop incoming traffic before changing owners or downgrading and
verify equivalent restrictions before accepting traffic again.

## Verification

Account lease target tests cover exclusions and conflicting rules. Service
configuration tests exercise live application and clearing. Retry and protocol
tests cover cancellation and cross-protocol concurrency. Upload tests exercise
the settings preview and deadline. Packaged downgrade is unverified.
