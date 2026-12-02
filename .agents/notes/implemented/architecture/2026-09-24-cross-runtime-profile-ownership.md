# Agent Note: Cross-runtime profile ownership

Status: implemented

## Problem

The Electron main process and standalone Node core use the same account, configuration and database files. Running both against one profile could race writes or credential migration.

## Decision

Both runtimes claim one per-user local endpoint before loading profile configuration, credentials or databases. The endpoint stays bound for the runtime lifetime and answers a bounded, versioned identity probe containing only runtime kind and PID. A second runtime reports the owner and stops before profile initialization. The CLI checks for a desktop owner before spawning, while the core lease remains the final authority for simultaneous starts. Unix sockets live in a private runtime directory and stale socket recovery is serialized by an exclusive guard; Windows uses a per-user named pipe. Failed core shutdown keeps the lease until process exit if the core cannot stop.

When standalone Core blocks embedded desktop startup, the desktop can ask permission to stop it
and relaunch. That permission applies to the Core identity observed for the prompt. The management
handshake identifies the profile, PID and process epoch, and the shutdown request carries that
epoch so a replacement cannot receive it. The desktop waits for ownership release before
scheduling a relaunch. The shutdown identity accepts the current release and version 0.34.0
because both use the same versioned management routes and enforce the epoch on shutdown.
Desktop attachment still requires matching application compatibility.

## Alternatives considered

- PID files cannot prove that the recorded process still owns this profile, and stale PID reuse can target an unrelated process.
- A lock-file-only scheme cannot distinguish desktop from core for a useful error and needs separate stale-lock arbitration.
- Starting both runtimes and coordinating SQLite writes would leave configuration, keyring migration and gateway side effects unprotected.
- Terminating a process by PID could interrupt database or proxy cleanup, and PID reuse could
  target a different process. The verified management request lets Core drain its work.

## Consequences

Embedded desktop and independent Core ownership are mutually exclusive for each user profile.
Desktop in standalone mode can attach to a verified Core. Automatic recovery from an embedded
startup conflict requires a compatible management handshake or a released lease. If the owner
remains and verification or graceful shutdown fails, the user can stop Core with its CLI and
reopen the desktop. The lease uses built-in Node sockets and the existing Zod dependency. Unix
stale recovery runs on a Unix CI runner.

## Verification

- Real local IPC tests cover acquisition, conflict, release, owner identity and malformed or oversized replies on Windows.
- Focused startup and launcher tests verify that a conflicting owner prevents profile initialization and child launch.
- Unix stale recovery is covered by a platform-gated test for a Unix CI runner.

