# Agent Note: Responses compact alias

Status: implemented

## Problem

Clients using the compact-named Responses path received a route-level 404.

## Decision

Register `POST /responses/compact` as a creation alias. Apply the same request limit,
credential policy, candidate budget, and audit protocol as Responses creation.

## Alternatives considered

A dedicated compaction API would require a contract for producing and resuming compacted
items. This alias serves clients expecting ordinary Responses generation on this path.

## Consequences

The alias supports the existing Responses request and return formats. Stored history,
account selection, upstream dispatch, and response streaming use their current owners.

## Verification

Loopback HTTP tests exercise the production handler and upstream client with JSON and SSE,
including a request larger than the default non-model body limit. The user-token wire
test covers candidate budget admission on the alias.
