# Agent Note: Scope weekly quota priority to a selected cycle

Status: implemented

## Problem

Users want to prioritize expiring quota on a subset of accounts without losing permanent routing preferences after a restart or partial update.

## Decision

Use the existing Core proxy configuration patch and store an optional weekly boost with a single family and bounded pairs of account IDs and reset instants. The lease policy checks eligibility, resolved model, quota and time for every selection. Expiry works even without a renderer. No raw credentials or account names are part of the selection.

## Alternatives considered

Overwriting account priorities and saving copies for restoration could overwrite later user edits or strand partially applied settings after a crash. Disabling other accounts could prevent fallback.

## Consequences

An absent or null setting uses ordinary routing. A completed selection can remain on disk until replaced or cleared. Its expired deadlines cannot grant priority for the next cycle. Older versions can discard this optional selection. Stop the boost before downgrading.

## Verification

Exercise selection and manual exit in weekly-boost.test.tsx, eligibility and expiry in account-lease-selection-policy.test.ts and persisted application through Core in service-config.test.ts.
