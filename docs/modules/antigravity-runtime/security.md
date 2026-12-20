# Client Credential and Recovery Security

This reference owns official-client credential destinations, local snapshots and recovery. Use [account switching acceptance](account-switch-acceptance.md) for live evidence and [global security rules](../../security.md) for shared requirements.

## Read-only Cowork runtime inspection

Cowork discovery and inspection remain separate from the Agy binary patcher. Discovery
admits regular Claude files under explicit roots/custom bundle layouts and records their
bounded size and SHA-256 fingerprint. A custom bundle whose canonical executable escapes
its bundle is refused. Direct symbolic runtime files are refused.

Inspection requires a fingerprint from admitted discovery, reopens the selected canonical
file, bounds descriptor reads to the admitted size plus one growth probe, and compares
the complete SHA-256. Oversized, changed or unavailable candidates return an unreadable
state with a rediscovery instruction. A source classification or write-free plan does
not authorize mutation, establish a valid executable signature, prove the exact running
installation, or verify client launch. Transactional backup/write/recovery, platform
process ownership and signing remain unimplemented for Cowork.

Source inspection requires valid UTF-8 and parses at most 1 MiB of complete JavaScript
with Acorn. Only unique top-level function declarations matching the frozen reverse
accumulation algorithm are eligible. Parameter/local bindings, loop conditions and
returns must agree; text in strings/comments and unrelated filters are not evidence.
Shadowed `Math` bindings are refused. Native/bundled payload extraction and nested
function scopes remain unsupported pending a verified format contract.

A pure original-to-8k preview preserves the exact UTF-8 byte count and all bytes outside
the selected function, then parses and checks the result again. It returns original and
preview hashes and the byte range; it performs no filesystem write. Recognized return-zero
and 35k legacy forms require version-matched original recovery material and cannot
produce a ready upgrade plan. See the [preflight decision](../../../.agents/notes/implemented/security/2026-11-05-cowork-structural-preflight.md).

## Local-account transport

Legacy local-account transport contains bounded account/identity metadata and closed error categories, without backup paths, raw database rows or credential-bearing backup objects. Snapshot restore accepts an account ID and reads its existing backup only inside the selected owner. The unused raw backup/restore renderer contracts are removed; internal durable backup codecs and native injection policy remain unchanged. Admission/drain covers both reads and serialized writes, and existing database primitives close their per-operation handles in `finally` blocks.

## macOS credential and SQLite chain

On macOS, Classic, IDE and Agy share the `gemini` / `antigravity` Keychain item.
Background reads run through a packaged macOS helper with a five-second deadline. It
checks the default keychain lock state and queries without UI. The system tool is used
only if access rules permit a prompt-free read. Each item shares concurrent lookups and
caches successful and missing results for 60 seconds. A denial or timeout stops retries
until invalidation or a fresh verification. Agy switch verification ignores cached results.
For local macOS development, run `pnpm run prepare:standalone` to build the helper.

Manager reads the previous value into process memory and checks it again before deletion.
It sends short encoded credentials to the system security tool on stdin with a five-second
timeout and uses the native adapter for oversized values or failed creation when still absent.
The system tool creates an item allowing access by other applications. Native creation can
have different access permissions. The payload includes a nested token and optional root ID token.

Manager verifies the new value before writing mirrors. Failed replacement attempts restore
and verify the previous value unless another login is detected. An unconfirmed recovery
requires checking the official client and signing in again if needed. Recovery covers the
credential value only. It cannot restore access rules, survive a process crash, or undo
earlier IDE database changes. The backup never enters diagnostics or a separate file.

Classic and Agy creation mirrors the CLI token, flat OAuth token and active Google account files
under `.gemini`. Writes are direct; POSIX permission changes to `0600` are best effort.
CLI mirror failure is nonfatal, OAuth mirror failure stops the remaining mirror writes, and
the account file replaces its old-account list with an empty list. Classic verifies replacement before mirroring. Agy verifies the system item's refresh token without file fallback and
requires the selected email from `~/.local/bin/agy login --status`. The Mac CLI badge uses
the same status command. Missing, ambiguous or unsupported status leaves the badge unset.
The probe runs asynchronously with an eight-second limit. It never executes imported
paths or searches PATH. A failed check does not undo earlier writes.

On a Mac with the shared session marker and standard CLI, choosing an account in
Manager checks the current official login without starting browser sign-in or logout.
A missing or different identity stops the switch before writing client state. Sign in
to the selected account in the official client before retrying. A saved Manager
account alone does not confirm the identity of a running client.
Classic checks the shared login again before finalization. IDE retains its separate
running-client check. Account badges for shared credential-store clients show the
shared login, which can differ from a running process until that process restarts.

Ordinary reads can fall back to CLI then OAuth files on a failed Keychain
lookup. Writes invalidate cached results. Installation verification reads the system
item directly. Malformed successful
output and process execution errors do not fall back.

Classic, Agy and pre-2.6 Mac IDE SQLite injection uses the shared `ItemTable` Drizzle schema, a best-effort
`.backup` copy and sequential upserts and deletions,
without transaction rollback or full-field readback. Native installation failure can fall
back to an existing client database and remain nonfatal even if that injection fails.
Identity-profile updates and optional service-machine-ID writes are also best effort.
Official-client identity and AI request acceptance must therefore be checked independently
of the Manager's success notification. See the
[macOS credential decision](../../../.agents/notes/implemented/security/2026-10-14-macos-client-credential-chain.md).

## Target isolation

Classic credential-store switches update the host system credential and, on Linux, the required Classic cache. After successful primary readback on Windows and Linux, a Classic account switch also updates the plaintext fallback `~/.gemini/antigravity/antigravity-oauth-token` if the Hub directory exists. Treat this file as private account data. Linked profile directories and linked fallback files are skipped. A failed fallback update logs a warning and can leave Hub displaying the prior account. Correct profile access and repeat the switch.

Ordinary Windows and Linux IDE switches on version 2.6 or newer synchronize the captured profile's SQLite UnifiedStateSync desktop identity, the operating system's `gemini` / `antigravity` credentials and `~/.gemini/jetski-standalone-oauth-token`. The desktop and embedded Agent have separate authentication readers; profile SQLite alone does not establish Agent identity. Unknown IDE versions, older IDEs and macOS retain their existing destination.

The transactional SQLite account writer invalidates the previous `authStateWithContextSentinelKey`
when replacing OAuth data. Other topic entries survive. The official client must rebuild its
session context. Verify the selected identity after restart before relying on the switch.

The runtime closes the captured IDE tree before required writes, verifies each destination and restarts the same installation/profile. It then checks the official Agent's `GetAuthStatus` and `GetUserStatus` through a loopback hub belonging to the newly launched main process. Every observed hub must report valid authentication and the selected email. Observation has a single deadline of 120 seconds on Windows and 30 seconds on Linux and macOS. Windows IDE can finish desktop sign-in before the Agent hub starts. Missing hubs, changed process identities, unsupported responses, and mismatches cannot finalize the Manager account. The hub's CSRF value comes from its `--csrf_token` argument or, for CLI 1.5.2 and later, which receive it through the environment, from `~/.gemini/antigravity/daemon/hub_<port>.json` only when that file names the same hub PID and port. The runtime accepts discovery files of at most 4096 bytes and stops waiting for the read at the same observation deadline. Replacement of the launched main process fails the check without waiting for the deadline. No generation request is made during this check. Responses and CSRF values remain inside the runtime.

Windows workspace launch uses [profile-local SQLite and Agent credentials](../workspace/runtime.md#credentials).
The file storage selector is scoped to the launched workspace IDE and its children. The ordinary
IDE switch owns writes to the Windows native credential and the standalone credential in the user's
home. The workspace card checks the identity returned by the Agent belonging to its IDE process.

Windows `agy` account switches update the local CLI session and Google OAuth files, then write and
read back the shared `gemini:antigravity` credential used by new CLI processes. Manager captures
the previous credential and file contents in memory before their writes. On failure, it restores
and verifies each affected value that still matches the switch's own write. An observed value
written by another process is preserved. If recovery cannot be confirmed, the switch failure
reports that separately. Close the clients sharing this credential and confirm the intended
account before retrying.

On Windows, current-account and local snapshot reads check the system credential first and use the
CLI session file when the system entry is absent. This system item is shared with desktop clients
that use the same credential target. Existing `agy` sessions can keep their old login and may write
it back on refresh. Finish those sessions before switching and start a fresh session afterward.
If the switch fails, close the previous sessions and retry the selected account or sign in through
the official client.

### Mac IDE 2.6 ordinary account switches

The IDE adapter synchronizes desktop SQLite, the `gemini`/`antigravity` Keychain item and
`.gemini/jetski-standalone-oauth-token`.
The Keychain value uses `go-keyring-base64:`, a nested token with `expires_in: 3599`, root-level
`auth_method`, `id_token_email` and optional `id_token`. The native adapter reads and writes
the item directly, with bounded reads and a short denial cooldown for passive fallback.

The standalone file contains the same JSON payload. `oauth_creds.json` and `google_accounts.json`
use the OAuth cache format, including an empty `old` account list. The dedicated
`antigravity-cli/antigravity-oauth-token` session is left untouched by an IDE switch. Standalone
replacement uses the existing private atomic writer; Google mirrors retain direct writes and
best-effort `0600` permissions. Backup failures, restored logins and uncertain recovery stop file synchronization. Other mirror failures warn and continue.

The shared SQLite writer provides a WAL-aware `.account-switch.backup` and transactional injection.
An injection failure stops later writes. After one full restart, the freshly launched IDE's own
`agy` hubs must confirm valid authentication and the selected email before account finalization.
Mirror warnings alone therefore cannot finalize a mismatched or unavailable Agent account.
Workspace provisioning keeps its previous SQLite-only route.

Mac IDE account reads return the complete nested access/refresh/expiry fields and root ID token,
so local snapshots and current-account display retain their required input. On failed Keychain
lookup, the search order is CLI token, standalone token, then flat OAuth. A separately selected CLI
session can therefore take precedence over the IDE standalone cache during fallback; the normal
successful Keychain lookup remains primary. Classic/Agy retain their refresh-token-only reader.

Native and file changes can partially succeed and are not automatically rolled back. The SQLite
backup does not restore Keychain access policy or credential files. Official-client sign-in is the recovery path when
native credentials are lost. Windows/Linux native recovery APIs do not apply to Mac.

## Windows Classic credential storage

Windows Classic uses `gemini:antigravity-unified` when `~/.gemini/antigravity-unified-session` exists and `gemini:antigravity` when it is absent. Reads, writes and switch verification check the marker independently. A missing unified credential reports no account. A marker access error stops the operation. Neither case falls back to a stale legacy account. Switching does not create or delete the marker or copy credentials between targets. Windows IDE and agy retain their existing credential targets.

The native adapter uses Koffi and Win32 `CredReadW`/`CredWriteW`. DLLs are loaded from the absolute Windows system directory. Reads do not create or mutate an entry; missing entries are distinguished from native failures. Returned metadata and payload size are validated before decoding, native read allocations are freed, and temporary write buffers are cleared. The payload remains raw UTF-8 JSON. The native integration fixture uses an isolated target, checks it through independent credential enumeration, and deletes only that synthetic target.

Windows IDE 2.6 ordinary switches reuse that native target. Recovery snapshots preserve exact payload bytes and writable metadata; entries with native attributes are rejected before mutation because their recovery is unsupported. The plaintext JSON sibling `state.vscdb.account-switch.credentials.backup` holds the pre-write native item and standalone file, including absence. It requires no Manager key. Capture occurs after shutdown, once per prepared operation, and backup write/readback must succeed before client state changes. It is replaced on the next switch; retain it with its corresponding SQLite `.account-switch.backup` for manual recovery. Historical encrypted records remain readable with their original key.

Windows IDE 2.6 and later ordinary switches write one Agent credential envelope to the native
item and the standalone fallback file. The account email and optional ID token are top-level
fields. The nested token carries its absolute expiry, `expires_in: 3599` and any enterprise project.
Each destination requires exact readback before the runtime starts the IDE and confirms its Agent.

`restoreWindowsIdeCredentials` is a trusted runtime recovery API, not renderer IPC. It holds the runtime's switch guard, refuses running official IDE/App clients, reads and validates the selected profile's backup, rejects redirected standalone paths, restores native credentials with full readback, and restores or removes the standalone file with byte readback. It does not restore SQLite or start the client. A separate maintenance process must first stop the Manager/Core owner as well; the switch guard is process-local. Keep clients stopped while separately restoring the matching SQLite backup, without mixing in a later WAL. Restoration across these stores is not atomic; a failed restore remains an error and preserves the recovery files. Moving a native recovery record to another HOME is rejected. Native recovery records restore the original environment; use account snapshots for account migration. Code rollback alone does not restore accounts.

## Linux Secret Service collections

When `secret-tool` is available on Linux, credential writes synchronize the same payload to the `login` collection and then the default collection. The default collection remains the application compatibility gate: a default-write failure falls back to the native keyring even when the `login` write succeeded. Both writes are bounded to ten seconds and diagnostics contain collection outcomes only, never credential payloads or raw process errors.

Linux native fallback reads and writes use the default `Entry` builder for service `gemini` and username `antigravity`. The Windows target `gemini:antigravity` is not passed to Secret Service, where an explicit target names a collection and can trigger a creation prompt. Native calls remain synchronous and do not inherit the `secret-tool` deadline; locked or unavailable keyrings remain explicit failures.

Explicit Linux Classic switches also atomically replace the official standalone cache at `~/.gemini/jetski-standalone-oauth-token` with the same payload. The official Linux language server can select this file instead of Secret Service. This application-owned credential cache is an explicit plaintext-file exception: its directory is created with mode `0700` and its file with mode `0600`, using the existing private-file writer. Failure to write the required file fails the switch rather than accepting only the keyring update. CLI switches do not update this Classic cache, and Windows and macOS retain their existing credential-store behavior.

## Linux IDE 2.6 recovery

Linux IDE switching uses the existing Koffi dependency with system libsecret to enumerate every
Secret Service item matching service `gemini` and username `antigravity`. Existing items in all
collections receive the same payload without changing their labels, attributes or collection.
An empty search creates one item in the default collection. Every item's bytes must read back
before the required standalone-file write. Snapshot reads reject divergent refresh-token owners;
access-token refresh in one collection is allowed and the latest expiry is selected.

Native calls use asynchronous Koffi dispatch with one ten-second GCancellable per operation.
Locked/unreadable items fail preflight; the adapter does not request an unlock during search.
GLib libraries remain loaded because their registered types have process lifetime. Native object,
list, table, error and secret-value references are released by their operation owner.

The plaintext JSON sibling `state.vscdb.account-switch.linux-credentials.backup` preserves each original
item's object path, exact secret bytes/content type, and standalone bytes/mode or absence. Capture
occurs after client shutdown and before writes. New records do not require a Manager key;
historical encrypted records can still be read with their original key.
`restoreLinuxIdeCredentials` holds the switch guard and requires every official desktop client to
be stopped. It restores original item secrets in place, removes newly created matching items, and
verifies complete snapshot equality before restoring the standalone file. If an original item was
removed or its provider object path changed, recovery refuses before native mutation; it does not
guess a destination collection. SQLite restoration remains a separate stopped-client operation.
Stop the Manager/Core owner before running a separate recovery process. Cross-store recovery is
manual and non-atomic; a failure remains an error and retains the protected backups.

Linux workspace provisioning retains its existing SQLite route. Ordinary IDE switching updates
shared Secret Service credentials and does not provide simultaneous workspace account isolation.

## Google OAuth scopes

Google authorization URLs request `openid` alongside the existing service scopes in the [shared scope definition](../../../src/shared/auth/googleOAuthScopes.ts). Explicit Agy switches write the same configured scope string to the generic Gemini OAuth cache. Windows/Linux Classic and IDE switches do not synchronize that cache; Mac follows the credential chain described above. Windows Classic validates the selected access token through Google's token-info endpoint before writing credentials and refuses the switch when `aicode` is absent. This prevents a client that signs itself out after startup from being reported as successfully switched. The prepared account writer requires epoch seconds and omits empty optional ID/project values. At the standalone Google cache API boundary, expiry values greater than `10_000_000_000` are treated as milliseconds and written unchanged; other values are converted from seconds to milliseconds. The internal switch contract remains seconds.

## Local snapshots and client recovery files

New Manager account snapshots store the existing version `1.0` envelope as plaintext JSON using atomic replacement and private file permissions. A snapshot can be copied to another machine without transferring the Manager master key. Capturing, reading and discovering plaintext snapshots never initializes encryption or queries the keyring. Loading the local account list attempts migration of every registered encrypted snapshot; selecting a snapshot also migrates it after successful decryption and schema validation. The original decoded JSON is atomically installed with all fields preserved. A byte comparison immediately before replacement refuses a newer capture, and a deleted snapshot is not recreated. Plaintext snapshots remain untouched.

List-time migration is serialized with capture, switching and deletion through the local-account owner. A failed file is retained and logged by sanitized account ID; the list remains available and other files continue migrating. Result logs distinguish migrated and failed counts. Selecting an unreadable or unwritable snapshot fails before client shutdown. Run the updated Manager and load the local account list on the original machine while its key is available before copying old account files elsewhere. Discovery of external account sources stays read-only. If the original key is unavailable, retain the old ciphertext and recapture or sign in again. Never log snapshot contents.

Before replacing a valid encrypted snapshot, migration preserves both exact representations in
`<snapshot>.migration-backups/<sha256-of-original-ciphertext>/encrypted.snapshot` and `decrypted.json`.
Each file is written atomically and compared with its expected bytes. Both confirmations are required
before the active snapshot is replaced. Existing backup files must match and are never overwritten;
a different original ciphertext creates a separate version directory. New directories use `0700`
and new files use `0600` where supported. Redirected backup directories and files are rejected.
An incomplete backup attempt leaves the current snapshot intact; completed backup files remain for
retry or recovery. A failed final replacement retains both backups and the original ciphertext.

Migration history is not automatically pruned and account deletion does not delete it. To recover,
stop the Manager/Core owner, preserve the current snapshot, then copy a selected `decrypted.json`
back to the snapshot path recorded in the account index. The JSON copy needs no original key.
Alternatively, copy `encrypted.snapshot` there while its original key is available; a subsequent
read migrates that working copy and verifies the retained pair. Keep the history files themselves
unchanged. Backup copies reside beside the active snapshot and do not protect against loss of the
entire profile or storage device.

Account snapshots, native recovery JSON, official-client SQLite state, its online recovery backup and required CLI/standalone OAuth caches contain readable tokens. Protect these files and their backups with OS account permissions; never attach them to diagnostics or source control. Intentional account migration transfers account snapshots, while native recovery records retain environment checks and do not serve as portable account exports. The SQLite recovery file preserves the state before the first write of an operation, including WAL data; it is not updated with replacement credentials. Recovery is manual with the client stopped and must preserve the database/WAL consistency. Multiple files within one selected client target are not one transaction: a later required-file or readback failure reports partial completion instead of success without writing another client's credential store.

The cache scope string describes configured requests, not verified grants for an individual token. Adding a scope does not upgrade existing access or refresh tokens. Accounts missing the grant require a new authorization flow and user consent; refreshing or rewriting the cache alone is not a scope migration. Existing account records and credential files are not rewritten automatically when the application updates.

## Classic terms state

Windows Classic retention reads the official app_storage.json only in the captured profile.
It observes the last accepted username and string standard/GCP flag, without accepting terms or
synthesizing an account's first acceptance. Its Manager-owned history lives under
.antigravity-agent/classic-terms/<profile-digest>.json, with format version 1 and at most 256
account digests with a terms type and, for records observed under `agy.onboarding`, a namespace.
Existing entries without a namespace use `jetski.onboarding`. It contains no plaintext email,
token or provider response. Digests are
local pseudonymous identifiers, not encryption. Entries belong to the exact canonical profile,
executable identity and product/build version; changed revisions or malformed history require
manual confirmation again. Unavailable client version leaves retention disabled for that switch.
The first baseline cannot establish which earlier client version originally accepted an existing
record. Exact legal terms revisions are not exposed by this storage contract; the official
standard/GCP check remains authoritative and no version-independent consent is inferred.

Writes require a stopped captured client and merge only the two consent fields into validated,
bounded official JSON. The owner rechecks process state and file contents before replacement,
uses a synchronized sibling temporary file and verifies readback. Links and oversized files are
rejected. Unrelated settings are retained. History is saved before replacing a valid baseline;
invalidation clears stale official fields before committing the new revision, so failed writes
cannot silently import stale consent on retry. Prelaunch recovery restores only this invocation's
consent fields and refuses to overwrite later acceptance. It reads the official file back before
confirming those restored fields. A missing file or changed consent fields fails recovery; unrelated
settings are not used to infer consent recovery. Failed recovery preserves the original switch
failure alongside the recovery failure, stops success publication and adds no automatic retry.
This consent-only recovery does not restore credentials. These are local filesystem checks,
not a lock enforced by the official client; independently started external writers can still race.
No raw file contents, paths or identities enter the new diagnostic messages.

## Cowork runtime IPC ownership

The `coworkRuntime` feature router owns bounded discovery, selected-target inspection,
source-only preview, transaction receipts and lifecycle admission. Selection and preview
UUIDs reference main-process snapshots. IPC callers cannot supply patched source, a
recovery destination, package eligibility or process callbacks. Reinspection compares
the selected hash; changed installations require a new selection and preview.

The production service has no verified Claude package adapter. All real discovered
targets therefore remain unsupported for mutation and process control. Windows writes
are denied, and `.app` targets require complete signing-resource recovery before any
future adapter can admit them. An exact standalone JavaScript match remains an
inspection-only preview and does not prove Claude product ownership.

For a recognized thin arm64 Mach-O Bun standalone executable, inspection can display
the payload envelope's file range. For the supported module table layout it also shows
the module count, the virtual entry name and its content byte range. The probe reads
only bounded format metadata from the selected file. Virtual entry names are displayed
as text and never resolved as filesystem paths. Unrecognized module metadata leaves
the envelope-only result available. Native targets remain ineligible for writes and
process control. Package identity, source extraction and the pruning function require
their own evidence.

The transaction implementation accepts only a trusted main-process unsigned-source
adapter that independently verifies package identity and exact-instance lifecycle.
Its immutable original backup and versioned journal remain under the Manager profile,
outside the installation. Restore checks package/version/instance, immutable backup
identity and the complete original structural plan. Current contents must equal the
recomputed patched bytes or the exact original. Preview and backup lookup are read-only.
Prepared and interrupted journal phases block another apply or manual start until
explicit recovery. Manual start rechecks ownership and selected bytes before dispatch.
Confirmed restore of original bytes and permissions reconciles the journal without
inspecting, stopping or starting the client. A mode-only restore uses the stopped-client
transaction. Changed target bytes, ownership, journal identity or backup material refuse
recovery instead of overwriting an external update.
Rollback checks current bytes and stopped-instance evidence before replacing anything.
Primary, rollback and restart failures remain distinct in typed receipts. Raw causes
remain in main. A successful write does not establish restart or functional acceptance.

General settings shows an explicit confirmation for each admitted action. Apply and
restore require a ready one-use preview and known selected-instance process state.
The result keeps file effect, recovery and restart separate. A lost reply requires
inspection before retrying with a fresh preview.

See the module's [remaining package and platform work](../../../src/modules/antigravity-runtime/cowork/TODO.md).

## Antigravity IDE plugin (ACP)

Cloud switching writes private files in the antigravity-acp directory under GEMINI_HOME (default ~/.gemini). On macOS the default home also uses the gemini / antigravity-acp keychain entry. Treat this directory and its backups as credentials. The owner preserves unrelated settings and only reuses a project for the same identity. It verifies writes before recording the selected target. Failed writes or database finalization trigger reverse-order restoration, leaving externally changed values alone. If restoration cannot be verified, inspect the plugin login before retrying. The desktop identity and global fallback stay unchanged.

Passive ACP detection checks the profile file first. Only a default macOS profile
directory without that file can trigger an asynchronous keychain lookup. Concurrent
readers share the operation. ACP and desktop reads have separate caches. Automatic switching compares the fresh keychain identity and any
existing file before replacing either. Custom Gemini homes never use this entry.

### Optional WSL ACP profile

The Windows profile setting `wsl-acp-target.json` in the Manager agent directory holds one distribution and user or `null`. A new target requires native consent. The Linux user, distribution administrators and anyone with access to its backups can reuse the Google login. Only configure a trusted distribution and dedicated non-root account. The helper writes only `~/.gemini/antigravity-acp/antigravity-oauth-token` for this operation. The login travels over stdin. Treat the refresh digest used for identity matching as sensitive too.

The helper holds a directory lock during verification and waits for Core to confirm account state. On rejection or disconnect it restores a prior value only while the file still matches the attempted write. An interrupted acknowledgment or simultaneous external change can leave the profile and history inconsistent. Verify the selected identity before retrying. Clearing the target preserves Linux files.
