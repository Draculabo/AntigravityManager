# Agent Note: Recent cloud account switches

Status: implemented

## Problem

Account switch notifications and diagnostics do not answer which recent attempts completed, what
triggered an automatic switch, or where a failed attempt stopped after the account owner restarts.

## Decision

The owner records one summary per completed attempt in a versioned setting in the profile's
cloud-account database. The summary stores IDs, dates, durations and closed outcome fields.
The Accounts page requests at most the latest 50 records from the selected owner and resolves each
account label using the current account list.

## Alternatives considered

- Renderer history would miss automatic switches and CLI-initiated switches.
- Reading diagnostic logs would mix user-facing status with support data and retain unrelated
  information outside the account owner's write path.
- A separate SQLite table would require a migration for a bounded list that uses a single indexed
  setting.

## Consequences

The setting starts empty on upgrade. Older owners ignore the key. The new read option is available
to matching Desktop and Core releases. A failed history write preserves the original switch
result. The explicit history request distinguishes unavailable storage from an empty list.

## Verification

The focused storage checks cover persistence, bounded retention and corrupt data. The account
status checks cover the explicit history request and diagnostic-only callers. The account UI
checks cover the visible outcome, trigger and failure stage.
