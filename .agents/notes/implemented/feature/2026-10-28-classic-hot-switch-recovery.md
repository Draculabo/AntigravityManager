# Agent Note: Classic hot switching with full-restart recovery

Status: implemented

## Problem

Hot-service discovery, termination or replacement failures must not make an otherwise restartable
account operation unusable. Native Windows Classic 2.23.0 acceptance initially returned partial
results for cloud and local B switches: new services and target credentials existed, but the
official consent slot still belonged to A.

The existing twelve-step failure report could not retain a recovered operation's complete
timeline. Local snapshot translation also discarded finalized diagnostics across owner/RPC/IPC
boundaries, losing support references and potentially reporting the same failure again.

## Decision

The [Classic coordinator](../../../../src/modules/antigravity-runtime/switch/classicSwitch.ts)
owns one hot attempt and at most one full restart using the frozen installation/profile. Cloud
and local owners retain account preparation, serialization, credential destination selection and
the final account-state update. The existing IDE route is unchanged.

The 2026-10-30 follow-up narrows the shared native observer's explicit-profile exception. A
same-executable descendant with a provable ancestry and the same explicit canonical profile as
its nearest client ancestor is a helper, not another main. Distinct or unknown profiles,
independent roots and different installations remain visible. Missing arguments never imply a
default profile. This corrects a native synthetic reproduction of issue #374's reported shape:
credentials change and the original main survives, but an exiting same-profile helper makes
service replacement and restart ownership fail. The reproduction does not establish that this
was the production reporter's cause. Strict captured-main identity checks remain unchanged.

Native Windows credential-store Classic attempts hot switching when the selected main instance,
installation-owned AI descendants and terms owner are available. Other platforms, WSL interop,
SQLite storage and absent/unrecognized layouts use restart. No version-label whitelist rejects
an otherwise restartable operation.

Hot preparation, consent capture, write/readback, service retirement, credential reassertion,
replacement and official consent-confirmation failures enter restart recovery. The restart owner
independently reobserves the original main instance; it does not require the failed service
observer to recover first. It uses the existing close, full-exit confirmation, target write/readback,
genuine consent restoration and single-launch sequence. Pending save prompts retain the existing
switch-only forced-cleanup policy, which can lose unsaved work.

A native Windows process snapshot can consume the last normal-close interval as the tree changes.
When that snapshot expires, cleanup uses its existing bounded phase to take a complete new
snapshot. A missing process requires no action. A survivor still requires verified creation,
executable and ownership evidence before termination. Initial observation failures remain terminal.
After Windows reports a successful forced close, an expired readback permits a separate bounded
exit confirmation. That confirmation cannot dispatch another termination.
The 2026-12-03 follow-up excludes a stale parent PID edge when a verified child creation time
predates the current parent. An official Classic 2.37.0 A-B-A run otherwise stopped before close
on this case. Native forced cleanup uses handles pinned during tree discovery. Windows can
recycle a PID after process exit, and the discovery library reports creation time in seconds.
Native creation time and ancestry qualify each handle, and termination verifies that identity
again on the handle it signals. This avoids asking a PID-based tree command to enumerate and
terminate descendants independently.
Launch preflight uses one native snapshot for installer detection and client identity. This keeps
the installer guard active without making a second full process enumeration consume the deadline.
Classic 2.36.0 retained its modern consent slot after replacing AI services during live checks.
When that slot belongs to another account, the terms owner selects the existing restart route
before any service is retired.

Original-instance replacement or user closure, installation/profile conflicts, updater activity,
unconfirmed full-tree exit, post-exit credential failure and uncertain dispatched startup remain
terminal. Recovery never relaunches after uncertain startup, writes after unconfirmed exit or
switches back to the old account implicitly. Prelaunch terms rollback retains its failure alongside
the initiating failure; launch dispatch prevents rollback against a possibly running client.

The official writer owns the live consent file. The hot route preserves genuine history and waits
up to five seconds for the official slot to match the selected account. A stale slot selects restart,
where the existing consent owner can restore a previously observed record. New consent still
requires the official dialog. No terms are accepted automatically and no live file is replaced.
The [current reference](../../../../docs/modules/antigravity-runtime/classic-switch.md) owns the
runtime contract and evidence limits.

One diagnostic identity spans entry, preparation, both attempts and final account state. A closed
trace records ordered starts/results, logical function owners that survive bundling, elapsed times,
continuation decisions, partial effects, native/process classifications, bounded cause chains and
allowlisted source coordinates. Its 32-event/48-KiB limit covers the finite operation. Supplemental
cause/frame truncation is explicit; a recovery summary stays within the existing 2-KiB public
diagnostic. Local snapshot errors retain that diagnostic through owner, private RPC and desktop IPC.

Successful recovery returns success and finalizes account metadata once. The operation owner
reports one recovered warning subject to existing consent; terminal reports retain both attempts.
Sanitized exports and Sentry projection validate closed evidence instead of arbitrary exception
prose, tokens, emails, user paths or command lines. Diagnostic logging or SDK dispatch failure
cannot reverse successful switching. Credential formats, database schemas, proxy configuration
and release behavior are unchanged.

Terminal Classic reports derive credential-write certainty from the last coordinator trace
effect. Each new write becomes uncertain until completion; a failed reassertion cannot inherit
the previous write's confirmed state. The presentation distinguishes written-but-unconfirmed
and uncertain changes without reporting successful client readiness. Closed identity evidence
uses categories and bounded counts only, with no process IDs, paths or command lines. Core owner
compatibility advances to `4` because older strict diagnostic decoders reject these fields;
the management response and handshake envelope versions remain unchanged. Externally managed
owners follow the [existing coordinated-upgrade guide](../../../../docs/upgrade-guides/next/process-diagnostics.md).

This decision retains the
[Windows close policy](../bug-fix/2026-10-27-account-switch-client-discovery.md) and
[proxy environment boundary](../bug-fix/2026-10-27-core-proxy-environment.md).

## Alternatives considered

- Stopping on hot-step errors would reduce availability despite a usable restart route.
- Ignoring hot errors or accepting a new PID would hide partial writes and the reproduced stale
  official consent state.
- Requiring service recovery before permitting restart would defeat recovery from service-observation
  failure itself.
- Unbounded retries or duplicate launches would amplify races and obscure uncertain effects.
- Automatically accepting terms or replacing a live consent slot would cross the consent boundary
  and race the official writer.
- Reporting only the restart error would lose the initiating failure. Reporting recovered
  operations as terminal failures would misrepresent the result to users and support.
- Ignoring disappeared captured mains or marking every completed credential write as switch
  success would hide real client replacement and incomplete readiness. Filtering only provable
  same-profile descendants fixes the known false-negative path without relaxing control guards.

## Consequences

Some Classic builds use full restart on cross-account changes even after service replacement.
This preserves availability; same-account hot switching can retain the main process. Process,
credential and consent observations do not prove a real AI response. Normal switching does not
automatically send a billable test message.

Native observations are not atomic. Process ownership and confirmed exit remain control
preconditions. Persistent permission, storage, update or upstream failures can defeat restart;
diagnostics describe observed effects and uncertainty instead of promising universal success.
Other platforms retain restart until native hot evidence supports them. An SDK event ID is not
proof of remote delivery.

## Verification

- The 2026-10-30 follow-up reproduced the same-profile helper failure with production observation
  and the Classic coordinator over native Windows fixture processes. Synthetic credential state
  changed while the original main survived, but the original observer retained the retiring helper
  and failed both replacement and restart ownership. With the production fix, same-profile and
  unscoped helper retirement complete; a different-profile descendant still prevents writes.
  All four cases pass on Node 24.22.0 and leave no fixture processes. Credential operations,
  configuration and update detection are fixture boundaries; no real account or official-client
  acceptance is established by this reproduction.
- Focused tests retain native permission causes beneath observation context, bound the new
  evidence to the existing public byte budget, preserve write certainty across owner transport,
  and reject older owner compatibility without account operations. This follow-up does not claim
  that every production event in the same Sentry group has the reproduced cause.
- The 2026-10-30 live follow-up uses the Windows x64 Forge package built from the uncommitted
  follow-up on `e1faed6c79f979d095ae84d39a87069f94c012d4`, with Node 24.22.0. Classic 2.28.2
  passes packaged Electron cloud/local A-B-A and packaged CLI cloud A-B-A. The exact original
  Windows system credential is restored, and packaged embedded/Core/CLI diagnostic acceptance
  preserves the existing master keys. These runs do not send an AI task or establish installer
  acceptance. Artifact hashes and sanitized reports are retained in the private local run directory.
- Native Ubuntu/WSLg production discovery passes four same-profile/unscoped/different-profile
  fixture scenarios with no credential writes or remaining fixture roots. A separately downloaded
  official Classic 2.28.1 passes all six CLI/Core cloud/local A-B-A transitions after explicitly
  authorized setup. Live Google identity, visible account and durable consent match each selected
  account; the isolated Core stops. These Linux transitions use restart and do not establish a
  Linux Manager package or Linux hot-switch acceptance. The initial Classic 2.19.1 matrix remains
  partial for B because its durable consent slot records another account; it is retained separately.
- Initial live preparation copied snapshot indexes with absolute backup destinations, refreshing
  historical acceptance snapshots outside the new profile. Their original bytes were not backed
  up and exact restoration is unverified. The corrected run starts with a new index and passes
  all six packaged transitions with owned backup destinations. The acceptance runner now rejects
  external or linked destinations before loading the runtime; a failing-before-fix subprocess
  regression and native Windows/Linux link checks enforce that boundary. This closes a concrete
  fixture-isolation gap in the [account SOP](../../../../docs/modules/antigravity-runtime/account-switch-acceptance.md)
  rather than changing production snapshot compatibility.
- Focused tests inject each hot failure and each reachable restart failure through the production
  coordinator, verifying one restart, post-exit reconciliation, one final account update, both
  failures and uncertain-startup behavior without another dispatch.
- Service tests cover installation/ancestry boundaries, PID reuse, actual retirement, replacement,
  independent restart ownership and late query results. Terms tests reproduce an old official slot
  without writing a running client's file.
- Owner tests cover embedded and private-RPC behavior. Local tests preserve the support reference
  through desktop IPC and existing error details. Trace tests cover logger/export/SDK normalization,
  closed projections, bounded supplemental data and diagnostic failure isolation.
- Windows Classic 2.23.0 CLI-owner cloud and local A-B-A passes all six official identity and durable
  consent checks after the consent-confirmation fix. The same-account hot route preserves the main;
  cross-account recovery uses new mains. Original Windows credentials are restored exactly and
  the isolated owner stops.
- Windows Classic 2.27.0 source-build Electron acceptance passes cloud and local A-B-A through
  real IPC. A separate CLI/Core run confirms four fresh AI replies across initial, same-account
  hot and cross-account recovered transitions. Official updated consent is completed manually.
  Both runs restore the original credential; desktop login settings and preferences are restored.
- Real Sentry SDK localhost receivers preserve the complete switch traces in standalone Node and
  embedded Electron, with nine passing fixtures each. Remote delivery, installers and other
  operating systems remain unverified. The [verification reference](../../../../docs/modules/antigravity-runtime/testing.md#classic-hot-switch-recovery)
  owns artifact/version limits and separates synthetic, native and provider results.
