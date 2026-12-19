# Agent Note: Classic Hub fallback ownership

Status: implemented

## Problem

Classic can retain an earlier Hub identity when its primary system credential changes.
A stale local fallback can then leave the welcome screen out of sync.

## Decision

Only a Windows or Linux Classic credential-store account switch with successful primary
readback updates the Hub fallback. Reuse the existing desktop envelope and private atomic
writer. Require an existing Hub directory and skip linked directories and non-regular targets.

## Alternatives considered

A shared credential-store hook would also affect IDE or CLI sign-ins. Creating a Hub
profile on an unused installation would distribute the account to an additional client.

## Consequences

An existing Hub profile can gain a plaintext OAuth file. A secondary write failure leaves
the verified primary selection intact and emits a warning without identity or path details.
Retry the Classic switch after correcting directory access. Switch back through the same
operation to restore the prior account. An interrupted switch can leave the previous fallback.

## Verification

[Windows switch tests](../../../../src/tests/unit/windows-agy-account-write.test.ts) exercise
an isolated profile, failed primary readback, stale content replacement, a failed rename,
a junction and CLI isolation. Official welcome-screen readback requires live acceptance.
