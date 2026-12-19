# Agent Note: Store model priority overrides with the account

Status: implemented

## Problem

A family priority cannot express different preferences for two series or a single reasoning variant. Changing the account default for a specific model affects unrelated requests.

## Decision

Add a nullable JSON column to the account using the existing immediate initialization transaction. Validate its map at the routing boundary and on SQLite reads. Store explicit model and series rules alongside the family fields. Refresh the in-memory lease only after the routing transaction commits.

## Alternatives considered

A separate settings map keyed by account ID would require additional synchronization on account deletion, backup and replacement. Dynamic SQLite columns cannot represent an open catalog.

## Consequences

Existing and newly created rows start without overrides. SQLite rolls back a failed schema transaction. Existing clients ignore the additive column. Replacing a row with an older client can lose the new rules. Keep a protected backup when downgrading. An invalid map is rejected during decoding.

## Verification

Use cloud-account-routing.test.ts for migration and preservation, cloud-account-proxy-dialog.test.tsx for user edits, and account-lease-selection-policy.test.ts for request-specific resolution. Recheck import and persistence suites with temporary databases.
