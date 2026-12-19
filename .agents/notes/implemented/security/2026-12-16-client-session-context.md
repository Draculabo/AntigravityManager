# Agent Note: Invalidate the previous desktop session context

Status: implemented

## Problem

An account switch could leave the previous account's raw JSON session context next to
the new OAuth entry in the same SQLite topic. Row readback alone did not expose this.

## Decision

Remove only the derived session entry while replacing OAuth in the existing transaction.
Leave reconstruction of session status and project eligibility to the official client.

## Alternatives considered

Copying the previous context can retain another account's data. Building a signed-in
context locally would assume the client has accepted the account. Clearing the entire
topic discards unrelated rows.

## Consequences

The client may require sign-in if it cannot rebuild the context. The existing pre-write
backup includes the original entry. A failed transaction retains the previous topic.

## Verification

The [SQLite regression](../../../../src/tests/unit/client-sqlite-switch-rollback.test.ts)
seeds raw JSON and an unrelated entry, interrupts a switch and compares the reopened
database, successful retry and original backup. Live client reconstruction remains unverified.
