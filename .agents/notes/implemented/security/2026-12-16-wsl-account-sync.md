# Agent Note: Explicit WSL account destinations

Status: implemented

## Problem

Windows cloud account switches left Linux CLI sessions stale. Copying credentials to every discovered Linux home would give unrelated users reusable account access.

## Decision

Keep a local list of explicitly confirmed distribution and Linux user pairs. Only the Windows switch owner replicates a committed account. Use a fixed helper under the named Linux user, pipe the payload through stdin and separate CLI and desktop files. Gate reload on the entire distribution's write results.

## Alternatives considered

Automatic home discovery cannot establish consent. UNC writes cannot guarantee per-user Linux permissions. A process-wide command-line match can terminate unrelated sessions.

## Consequences

The receiving distribution and user are trusted with the account. Users must revoke prior sign-ins separately when removing a destination. A failed replica does not invalidate Windows success. A process interruption can leave a partially applied group. Follow [the security guidance](../../../../docs/security.md#wsl-account-sync) before retrying.

## Verification

The WSL unit suite covers disabled, invalid, offline and partially successful groups. Disposable Linux checks cover private files, symlink refusal, conditional rollback, concurrent replacement and exact agy process matching. A live multi-distribution Windows switch needs separate acceptance.
