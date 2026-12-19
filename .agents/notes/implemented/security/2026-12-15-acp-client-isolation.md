# Agent Note: Isolate ACP cloud switching

Status: implemented

## Problem

An IDE plugin can use a different Google account from the desktop, IDE and CLI. A desktop fallback could replace the wrong profile.

## Decision

The Core owner accepts ACP only as a cloud target. It matches a unique local refresh identity for automatic selection, checks it again before writing and reads back each changed store before database finalization. Owner compatibility 33 keeps earlier clients from interpreting the expanded target set.

Passive default-home macOS discovery shares a single pending read with a three-second
abort signal and a one-minute failure cooldown. It never caches the secret after
completion. A switch reads the current entry independently and rejects an automatic
write if either store no longer identifies the expected account.

After finalization only, a changed profile can request IDE-managed restart.
Require an exact server image under the selected profile and recheck creation
time and path. Windows also pins the process handle. POSIX uses SIGTERM after
a fresh observation, which cannot eliminate the final PID reuse race.
Command-line and working-directory matches cannot establish ownership.
A failed reload leaves the saved account intact and requires manual reload.
No restart is attempted on rollback or an unchanged profile.

Windows can route the unified agent to a separate WSL user after explicit native consent. A dedicated destination avoids broadening existing desktop sync consent. The target is optional and applies only to ACP. The Linux helper verifies the selected user's file under a lock and waits for Core finalization. On abort it conditionally restores the previous bytes. Interrupted confirmation requires a fresh identity check. Clear the target to restore local routing and sign out in Linux separately. Existing processes retain their own session.

## Alternatives considered

Windows testing showed that the unified CLI agent could start a session with the shared identity even when the standalone profile was empty. A separate data directory does not establish a separate login. Treat a running unified agent without a verified standalone server as incompatible with independent switching. Never temporarily replace the shared credential or signal a CLI process to simulate isolation. Process arguments are evidence of incompatibility only. The existing rollback contract is unchanged.

Adding ACP to the desktop launch enum would expose unsupported snapshot and process operations. A cached active account alone cannot establish which profile the plugin uses.

## Consequences

The additive switch code `acp-shared-login` lets the account view explain why retrying the same action cannot switch an independent account. It carries no process arguments or identity data. Clients without this code fall back to their generic switch failure. A rejected switch needs no credential recovery.

The plugin owns sensitive files and the default macOS keychain entry. On failure, restore only values still matching the attempted write. Concurrent changes require manual identity verification. A crash across stores can leave a partial update.

## Verification

Run the ACP client, switch owner, account card and Core management client tests. Verify native keychain and live plugin behavior separately on supported hosts.
