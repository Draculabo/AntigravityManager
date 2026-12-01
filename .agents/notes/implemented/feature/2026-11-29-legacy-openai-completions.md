# Agent Note: Legacy OpenAI text completions

Status: implemented

## Problem

The route dropped legacy generation controls, returned only the first candidate in JSON, and
exposed Chat Completion events to streaming clients.

## Decision

Validate and normalize the legacy request at ingress and project the text-only protocol at
egress. Reuse the existing model routing, account policy, generation deadline and SSE backpressure.
Retain additional candidates during aggregation when the request asks for multiple candidates.
The streaming adapter follows the primary candidate.

## Alternatives considered

A separate generation pipeline would repeat account selection and failure handling. Changing
the shared Chat wire response would affect clients using Chat Completions directly.

## Consequences

Callers supply an explicit model and consume Legacy Completions SSE. The
[upgrade guide](../../../../docs/upgrade-guides/next/legacy-text-completions.md) records the
client changes. The route uses the existing persistent formats.

## Verification

The [HTTP contract coverage](../../../../src/tests/unit/legacy-completions-http.integration.test.ts)
exercises gateway ingress, request mapping, candidate projection and streaming with a
controlled upstream. It covers the neighboring Chat route independently.
