# Workspace Runtime Ownership

The workspace module binds an account and project to an IDE data directory. The runtime module
owns executable selection, credential preparation, process observation, launch and exit confirmation.
Workspace profiles reuse these boundaries rather than introducing another credential authority.

If the configured executable can no longer be found, the launch error directs users to select it
again in Settings under Client locations and launch options. This check runs before credential
preparation or process launch.

## Session activity

The Workspaces page opens on the Session activity tab. It lists local Antigravity
sessions from the desktop, IDE and CLI data directories, including sessions for
projects outside Manager's workspace profiles. It shows waiting and running
sessions first and retains completed sessions for 24 hours after their last
activity. Shared desktop and IDE records can appear with an App / IDE label.

The list streams pages and watches local files during the initial scan.
Each scan owns its watchers until cancellation or idle expiry. The live refresh
also discovers client directories created after the page opened. Watchers
rescan a directory after reconnecting. Snapshot reads and subagent summaries
run in batches without dropping later files or children. Detail responses
include the full current checklist and all recorded tool calls for each returned turn.

The
scan indicator clears when the initial queue drains. Live observations, the
selected session and the open execution log refresh every three seconds,
including when the window is unfocused. An agy CLI conversation can appear
from its local database before the summary or transcript exists. A database
write is enough to make a row discoverable. History rows show indexed metadata
first, while transcript titles and detailed statistics are filled in batches
after the initial list is usable.
Database writes indicate recent activity. Waiting and running states require
evidence from the client index or life cycle events. Generation metrics update
as the client writes generation records. Recorded requests replace transcript
usage for their turns. When all records map to turns, totals also include
transcript usage for turns without recorded usage. The overview shows the latest recorded
input split by cache reads and new input, and expandable session totals for token
categories, requests, errors, and tool calls. Reference costs are estimates in
USD based on the bundled standard API rates. The overview identifies context estimates after
compaction and shows separate planning and execution windows when the
generation records identify them. The subagent summary includes all indexed
children with readable metrics. The service reads up to 16 children at a time.

The overview uses the interface language for context categories and recognized
retry reasons. It shows unrecognized client categories with their recorded labels.
The conversation starts with the latest 10 turns. Load older records adds
the preceding 10 turns to the searchable history. A prompt appears only when
the transcript contains one. The overview still uses the full session.
Older turns and execution steps are fetched with cursors until the source is
exhausted. The initial page size controls rendering work only and does not
discard valid history. `pnpm run check:business-data-limits` guards the known
source-of-truth paths against reintroducing silent business-data truncation.

Task progress shows the latest turn's phase, recent tool calls, and recorded
durations. A session can show recent steps without a task checklist.
Running sessions expand by default. Finished sessions show a fixed duration
when the transcript or a client lifecycle event establishes the end time.
Previous steps stop showing as running. While active, the displayed timer
advances each second from recorded timestamps. The panel includes available
retry information and current checklist completion.
When a tool starts, the progress card can show the hook's tool name before the
transcript contains a step. Once a matching step arrives, the card uses its
recorded command or file label when available. Subagent status appears alongside
the task progress, with an action when the child trajectory reports one.

Manager reads the client summaries, transcripts and generation metadata on
demand. The session list groups by the last observed account for
each session. When a session has no account observation, Manager uses the
client's last known login and labels it in the details. For a shared App / IDE
record with two distinct known logins, a matching last confirmed Manager
switch resolves the ambiguity. For a desktop client that uses the system
credential store, a confirmed Manager login takes precedence over its SQLite
record. On Windows, the CLI fallback uses the account
label from the native Antigravity credential store. Sessions without usable
identity evidence remain visible under Account unknown. Per-turn usage
attribution requires matching observations on both sides of the turn.

Manager assembles conversation turns and identifies AGY replies from the client
transcript. It pairs compact and full records by step, type and occurrence and
uses the longer message text when available. The transcript remains readable
when auxiliary metadata is unavailable. A partial trailing line marks the
overview and execution log as incomplete until the remaining bytes arrive.
The overview also indicates when only a prompt has been recorded.
The session activity service admits transcript and database paths under the local
client roots. It validates transcript entries and database rows before projecting
turns, progress, and usage for the renderer. The service collects local records,
indexes, and live observations before it ranks sessions and builds list rows.
The native traffic worker reads generation records directly from SQLite. The
worker and session detail use the same generation request projection.
The Conversation tab indicates when a turn has no recorded reply. Its search
matches prompts and replies in the loaded turns, shows excerpts with the matched
text, and locates the selected turn. The session list search also
accepts a conversation ID.

The Execution log combines model generations, tool and MCP calls, and context
compaction for the selected conversation and indexed child agents. It loads
100 matching steps per page, with untimed steps after dated entries. Each page
continues after the previous session and step identifiers. The combined view reads
every indexed child, yielding between reads. Selecting an individual agent reads
only that conversation. More pages do not imply an incomplete source record.
In development, renderer hot updates can expose the execution log before the
running Electron main process has loaded its RPC route. If Manager prompts
for a restart, quit Manager completely and start it again.

Overview shows a collapsible task list when the client records one, context
usage and session statistics. Missing timing and cache metrics have no numeric value.
Token totals identify SQLite usage, provisional transcript usage or a mix of
both. The unfiltered main or all-agent timeline shows a live tool while its
hook is active, even before the client writes a step.
The Model requests view compares time to first token, generation speed,
total request time and output tokens across calls. Expand a call to see
streaming time and end-to-end speed. Generation
speed uses the streaming duration for calls with reliable streaming timings.
End-to-end speed uses the whole request duration.

The Context window initially shows the main agent. When the client index links
subagents to the selected session, the context selector can show each one's
own token usage and window limit. Manager reads only the selected subagent and
refreshes its metrics on the same schedule as the session. An indexed subagent
without recorded metrics appears as Unavailable.
When the recorded chat-message breakdown identifies user messages, model replies,
tool results or checkpoints, the card shows those categories separately.
Unclassified tokens remain under Chat Messages. The breakdown keeps the same
total and window limit as the context snapshot.

Tool and MCP calls expand individually. The detail shows the available target,
summary and timing. Expanding a call with recorded output loads a bounded,
credential-masked preview of that call. Ordinary output, including email
addresses and local paths, is displayed as recorded. Environment templates
can be previewed. Credential files and private key results stay in the client.

On first use, Manager adds its own entry to the official global hooks
configuration. An existing Manager group gains the `PreToolUse` handler if
that entry is absent. The selected session can show the upcoming tool name
before the transcript contains its result, and `PostToolUse` ends that action.
Model response text and generation metrics still depend on client writes.
Manager matches live observations by client storage and conversation ID.
Hooks without an identifiable client cannot supply session data. A delayed
SQLite write can refresh final statistics without reopening a completed
session. A subsequent transcript update can mark the session active again.
Manager adds a CLI status line when the key is absent. Existing keys
and comments are preserved. These integrations capture bounded lifecycle,
identity and context data in Manager's profile. The original clients continue
to own the transcripts. When live observations expire, a recent transcript
update appears as Recent activity. A missing metrics field appears as
Unavailable.
Manager compiles the TypeScript recorder into a self-contained file for the
client hook. The hook validates incoming events and Manager validates the
observation records when it reads them.

On Windows, the Antigravity App action navigates to the selected conversation
ID using an existing local debugging connection on the running App. The action
checks the App's local window route before reporting success. The Antigravity
IDE action opens the workspace. The CLI action resumes an eligible session by
conversation ID in a new terminal. Shared App / IDE records offer both clients.
CLI sessions use the local project from the summary database's `workspace_uris` first.
If unavailable, Manager uses the live observation and then local session metadata.
The target must still be an existing directory when opened.

CLI resume uses the executable configured in Manager, with the existing
automatic discovery used when no configured executable is available.
On Windows, PowerShell starts AGY directly in a visible console in the session's
workspace. A successful open reports that Windows accepted the launch. The CLI
owns the console and reports any errors while loading the conversation.
Approvals remain in the original client.

## Credentials

A prepared writer receives the resolved executable and directory from its launch context and an
explicit workspace purpose. The writer stores the desktop account in `User/globalStorage/state.vscdb`
inside that directory on every platform. It preserves unrelated rows and backs up an existing database
before replacing account state. On Windows, the launch also writes the selected account to
`home/.gemini/jetski-standalone-oauth-token` inside the workspace. The IDE and its child processes
receive `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1` and resolve credentials from that home. The workspace
launch omits inherited Antigravity directory overrides. The ordinary account switch owns the shared
Windows credential. See [client credential security](../antigravity-runtime/security.md#target-isolation).

The workspace credential path must have physical directories. Manager checks that path before
writing SQLite and checks the file after atomic replacement. A failed credential write stops launch.
Retrying a stopped workspace writes the current binding to both workspace destinations. The
official client owns first-run notices. Shared extensions, editor settings and explicitly linked
shell configuration remain available inside each workspace under the same OS user.

## Operation and process scope

One profile operation lock covers fresh profile lookup, strict process observation, credential
preparation and writes, provisioning and confirmed launch. An already running profile returns its
observed PID without rewriting credentials. Concurrent starts for the same profile share the current
start result. A primary IDE operation excludes concurrent profile operations before any mutation.
Independent profiles retain their own operation leases and credential files on Windows.

On Windows, workspace cards report the Agent account separately from process state. The account is
verified only when the running profile's own authenticated Agent reports the bound email. A different
email is shown as a mismatch. Missing or inconclusive evidence is shown as unverified. Identity
observation uses neither the launch nor the switch lock and sends no Agent email to the renderer.

Changing a running profile's account or project holds the same operation lease through confirmed
shutdown, metadata persistence and one full restart. Name-only edits do not restart the client.
Failed shutdown preserves the old binding. A persistence or restart failure remains an error;
the UI refreshes saved metadata even on failure rather than claiming that the old binding is active.
An uncertain restart returns `RESTART_UNCONFIRMED` with a saved-settings message and does not
dispatch another instance automatically. Account or project changes allow the existing shutdown
timeout to escalate to a confirmed forced exit within the selected profile's process scope.

List status uses one process snapshot for all profiles. Unavailable observation is shown as unknown,
not as confirmed exit. The running control does not promise an unsupported window-focus action.

Ordinary IDE operations retain configured or observed primary-profile selection. They exclude only
unambiguously identified managed workspace directories, preserving explicitly configured primary
directories and conflicts from unknown or malformed process metadata. Explicit workspace operations
select their own data directory, overriding a primary configured directory argument. Subsequent hot
service, startup and forced-close checks preserve that scope, creation time and executable identity.
Closing one workspace never authorizes closing a peer profile.

Native Linux and Windows discovery excludes same-executable descendants of an observed client
when they have no explicit data directory. Ancestry and creation times come from the same snapshot;
separate roots, explicit directory instances and different installations remain candidates.
This prevents a transient Linux fork before `exec` from becoming an implicit primary destination.

Managed-directory classification uses the Manager's profile namespace independently of whether WSL
launches a Linux client or a Windows executable. Mounted Windows profile paths retain Windows
case-insensitive classification when canonical process paths use different letter casing.
Editor settings and extensions use the captured
client runtime; Linux clients do not inherit Windows extension binaries merely because they run
under WSL. The settings source is the IDE user directory.

Classic keeps its existing hot attempt, single full-restart recovery and complete diagnostic timeline.
Workspace launch is a cold-start operation; an uncertain launch does not dispatch a second instance.
An observation failure is not evidence that a profile has stopped.

## Deletion and partial effects

Deletion holds the profile operation lock until exit confirmation, contained-directory cleanup and
metadata deletion finish. A running profile requires an explicit stop request; a failed or cancelled
close stops deletion. Cleanup checks both the lexical and real parent path against the managed
profile root. Access failure is not interpreted as a missing directory.

Directory cleanup precedes metadata deletion. A cleanup failure retains the profile record for
diagnosis or retry and reports its original cause. Some files may already have been removed; they
are not restored. If metadata deletion fails after successful cleanup, the record remains but its
directory is already absent. A subsequent launch can recreate the directory from the bound account;
it cannot restore deleted workspace history. A launch rechecks profile existence under its lock so
an earlier lookup cannot recreate a profile that deletion has removed.

## Validation and recovery

Customization sharing is optional for startup. Each sharing step reports its outcome; batch
synchronization holds the stopped-profile lease and defers running or busy instances. Failed steps
are not counted as reconciled. Existing customized physical directories are preserved. Recognized
scaffolding is renamed to a unique sibling sharing backup before linking; link failure restores the
original directory when the destination remains absent. If restoration fails, the backup remains
available and the operation reports failure. Backups are not automatically deleted. Never infer an
empty configuration from filenames alone. Sharing never fabricates consent or copies OAuth files.

The lifecycle-owner and deletion tests exercise busy-before-write behavior, coalesced starts,
observation failures, stopped-state leases and incomplete cleanup. Primary-profile, preflight,
hot-service and captured-tree tests cover peer survival and unknown-owner rejection. The native
client-account integration script verifies distinct SQLite destinations, peer preservation and
unchanged namespaced Windows credentials.

Live acceptance additionally requires separate fresh official sign-in transitions, provider-populated
matching identities, A/B concurrency, peer survival while A restarts and verified shared-credential
restoration. Account text and tokens stay out of reports. These checks do not establish concurrent
AI generation, macOS keychain behavior or every future official-client version.

Rollback restores code behavior; it does not restore deleted directories or overwritten account
state. Stop the affected profile before restoring its database and WAL-consistent backup. Existing
workspace rows and client credential formats are not migrated by these ownership changes.
See the [upgrade instructions](../../upgrade-guides/next/workspace-credential-ownership.md) when
replacing a build that used another Windows IDE credential destination.
