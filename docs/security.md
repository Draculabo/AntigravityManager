# Security and Data Boundaries

This document defines the security-sensitive boundaries that repository changes must preserve. Read it before changing preload exposure, IPC, credentials, logging, persistence, proxy authentication, updates or external process execution.

For partial writes, uncertain outcomes and failed recovery, follow [failure ownership](error-handling.md). The affected feature remains responsible for establishing safe state; diagnostics alone do not establish recovery.

## Trust model

- Electron main, preload and renderer are separate trust zones.
- The renderer receives only APIs explicitly exposed through `contextBridge` in [src/preload.ts](../src/preload.ts).
- IPC/ORPC, HTTP, filesystem, database, process, worker and deserialization inputs are runtime boundaries and require validation before trusted use.
- TypeScript types alone are sufficient only for typed values that never crossed a runtime boundary.

Do not expose general-purpose filesystem, process execution, Electron IPC or credential APIs to the renderer. New preload methods must be narrow, typed and backed by an allowlisted main-process operation.

## Sensitive data

Sensitive data includes access and refresh tokens, API keys, authorization headers, session secrets, credential payloads, account recovery material and any value that can be exchanged for account access.

- Cloud-account OAuth tokens are stored as JSON in the user's local SQLite database. Protect the
  profile directory and its backups with OS account permissions; anyone able to read the database
  can read those tokens.
- Other credential stores retain their existing keyring or encrypted-storage policies.
- Account snapshot and client-recovery files use plaintext JSON with private file permissions.
  New files do not depend on a machine-bound key. Historical encrypted files require their
  original key only while being read; see [client credential storage](modules/antigravity-runtime/security.md#local-snapshots-and-client-recovery-files).
- Do not put credentials in logs, test fixtures or diagnostic snapshots.
- Do not copy production credentials into tests, bug reports or Agent Notes.

## Logging and errors

Logging may include operation names, provider names, status codes, sanitized identifiers and bounded diagnostic metadata. It must not include raw authorization values, credential payloads, request bodies containing secrets, or unbounded external responses.

Errors sent through IPC or HTTP must expose information needed by the caller while keeping internal stack traces, secrets and provider-sensitive payloads out of normal user-facing fields. Internal diagnostics may retain a sanitized stack in trusted logs when existing logging policy permits it.

When adding a new sensitive field, update the central masking behavior and its tests before logging objects that may contain that field.

## Persistence

- Bind SQLite query values through Drizzle. See the [persistence instructions](../src/shared/persistence/AGENTS.md#database-safety) for SQLite expression and driver boundaries.
- Validate rows and serialized payloads when reading them from storage.
- On-disk format changes require an explicit version, migration or rejection policy.
- Backup and restore paths must preserve transactional safety and must not silently produce partially restored state.
- Credential migration must fail clearly when every usable credential source fails; it must not erase the last recoverable value before replacement succeeds.

Database schema, durable payload and credential-location changes require an Agent Note because they impose compatibility and recovery obligations.

## Proxy and external services

A partial gateway network update preserves every omitted field, including LAN access,
filter mode, list precedence and trusted proxy ranges. An empty list clears only that
list. If a previous edit reset an unrelated rule, restore it from a trusted backup
or re-enter it before allowing remote traffic.

### External request boundaries

- Treat upstream responses and error payloads as untrusted input.
- Bound retained or emitted bodies, metadata, item counts and timeouts at the point where the complete value is known.
- Do not forward internal credentials or administrative details to downstream clients.
- Enforce authentication and authorization in the operation that performs the protected action, not only in UI visibility or prompt/schema filtering.
- Preserve protocol error semantics without returning raw provider secrets or internal implementation objects.

## Updates and external execution

Installer, updater, shell, subprocess and binary-patching changes are high risk. Validate exact targets and arguments, preserve platform quoting rules, and avoid command construction from untrusted strings. Update sources and artifacts must retain the repository's existing integrity and signing expectations.

## WSL account sync

On Windows, Settings → Account → WSL account sync accepts up to 16 trusted
`distribution:user` pairs separated by commas. Confirm new recipients in the
native prompt. The local agent directory stores only the recipient list in
`wsl-account-targets.json`. The default is empty. Clearing and saving stops
future copies. It does not delete previous copies or revoke their access.
Remove old sign-ins in the receiving clients and revoke grants if appropriate.

Each successful cloud account switch, including automatic switches, can send
reusable credentials to those Linux users in distributions listed as running.
Only select trusted distributions and users. They require /usr/bin/python3
(3.9+ with pidfd support for reload) and private, user-owned Linux directories.
Vite embeds `credential_helper.py` as text at build time. WSL runs that fixed
source with Python in isolated mode. Account data travels through standard
input and the helper does not install a script in the distribution.
The agy target writes only `.gemini/antigravity-cli/antigravity-oauth-token`.
Classic and IDE write the standalone and Hub fallbacks and Google OAuth and
account files. ACP and workspace preparation do not trigger replication.

The helper uses private replacements and checks readback. On write failure
it attempts to restore replaced files while preserving subsequent edits.
Successful homes keep their new values. Any failed home suppresses reload
for its distribution. Reload sends SIGTERM to matching processes of selected
users. Restart the client if its supervisor does not restart it. A timeout
or interruption can leave mixed state. Check the receiving clients before
retrying. Windows remains switched. Logs report group outcomes without tokens.

## Required evidence

Use [testing.md](testing.md) to select focused tests. Security-sensitive changes normally require:

- the owning behavior test;
- a test demonstrating rejection or sanitization at the actual runtime boundary;
- `pnpm run type-check` when a public or cross-process type changes;
- platform-specific evidence when behavior depends on the OS keyring, native modules, Electron packaging or installers.

If platform evidence cannot run locally, report it as unverified rather than replacing it with a mock-only claim.

## Topic guides

Start with the owner matching the changed boundary. These guides own implementation-specific
contracts and exceptions to the shared rules above.

| Boundary                                                                | Current owner                                                                                |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Account storage, OAuth sessions, public account views and import/export | [Cloud-account security](modules/cloud-account/security.md)                                  |
| Official-client credentials, snapshots and recovery                     | [Client runtime security](modules/antigravity-runtime/security.md)                           |
| Private RPC, configuration and selected-owner admission                 | [Runtime transport security](security/runtime-transport.md)                                  |
| Reporting consent, diagnostic projections and SDK receipts              | [Diagnostic privacy](security/diagnostics.md)                                                |
| Preload validation, error attachments and updates                       | [Desktop security](modules/app-shell/security.md)                                            |
| Audit/Thought content, coding-tool files and local media                | [Gateway security](modules/proxy-gateway/security.md)                                        |
| Identity-profile management transport                                   | [Identity-profile security](modules/identity-profile/overview.md#account-transport-security) |

Existing section links remain navigation entries for the moved topics below.

| Topic                                                                                           | Current owner                                                                              |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| <a id="schema-diagnostics-and-node-reporting"></a>Schema diagnostics and Node reporting         | [Guide](security/diagnostics.md#schema-diagnostics-and-node-reporting)                     |
| <a id="correlated-operation-reports"></a>Correlated operation reports                           | [Guide](security/diagnostics.md#correlated-operation-reports)                              |
| <a id="proxy-traffic-and-thought-persistence"></a>Proxy traffic and thought persistence         | [Guide](modules/proxy-gateway/security.md#proxy-traffic-and-thought-persistence)           |
| <a id="linux-secret-service-collections"></a>Linux Secret Service collections                   | [Guide](modules/antigravity-runtime/security.md#linux-secret-service-collections)          |
| <a id="google-oauth-scopes"></a>Google OAuth scopes                                             | [Guide](modules/antigravity-runtime/security.md#google-oauth-scopes)                       |
| <a id="local-snapshots-and-client-recovery-files"></a>Local snapshots and client recovery files | [Guide](modules/antigravity-runtime/security.md#local-snapshots-and-client-recovery-files) |
| <a id="coding-tool-configuration-files"></a>Coding tool configuration files                     | [Guide](modules/proxy-gateway/security.md#coding-tool-configuration-files)                 |
| <a id="classic-terms-state"></a>Classic terms state                                             | [Guide](modules/antigravity-runtime/security.md#classic-terms-state)                       |
