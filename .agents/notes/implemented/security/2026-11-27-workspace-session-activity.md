# Agent Note: Local workspace session activity

Status: implemented

## Problem

The Workspaces page needs to show local Antigravity sessions and let users return
to the client. Sessions can start outside Manager or continue after an account
switch. The workspace's configured account is therefore insufficient evidence
for attributing a turn.

## Decision

The workspace feature owns listing, inspecting, and opening sessions. The
renderer sends a storage family and session UUID over typed IPC. The main process
validates the request, resolves the session under known local client roots, and
returns the fields needed by the view. For records shared by App and IDE, it
verifies the requested client choice and resolves the workspace before opening it.

File admission checks paths and read limits. The transcript and SQLite readers
validate records before passing them to the session projection. The projection
builds turns, context, and progress from the decoded data. It can still show
recorded replies when generation metadata is unavailable. Session details and
native traffic share the generation request projection.

See the [workspace runtime reference](../../../../docs/modules/workspace/runtime.md#session-activity)
for the data sources and display behavior.

Manager registers its named hook and adds a CLI status line only when the slot is
free. It adds missing handlers to its own hook group and checks for concurrent
configuration changes before writing. The `PreToolUse` handler records the tool
name and returns `allow` in accordance with the client hook protocol. Subsequent
hooks and the client's permission checks still run.

The TypeScript build bundles the recorder with its input schema. The recorder
writes lifecycle observations to Manager's profile. Observation files exclude
prompt text, tool arguments, and tool results. The client retains its own
conversation records. Caller-visible errors omit parser and filesystem details.

Expanded tool output is a separate read operation scoped to a validated session
and call identifier. The main process projects a bounded excerpt, masks
recognized credentials and withholds credential file and private key results.
Local paths and email addresses stay visible in the preview. Polling metadata
does not include output text.

Subagent context uses a separate read operation with validated parent and child
UUIDs. The client index must confirm the relationship in the selected storage
family before Manager reads the child's metrics. The renderer cannot choose a
filesystem path or use a hook's display label to identify a child. Reading only
the selected child's context keeps polling independent of the number of children.

Execution timeline requests use the same client-index membership check. The
timeline exposes bounded step metadata. Expanding a tool invokes the existing
preview path for the tool's own conversation.
Step type filters apply before the timeline's output limit so a busy session
can still show less frequent event types.

The native traffic worker reads generation metadata from SQLite under the roots
resolved by the main process. It hashes the request identifier together with the
conversation ID. Request records contain usage and timing metadata. Raw prompt
bodies, tool arguments, headers, provider error text, and raw request IDs stay
in their source files. The main process validates the worker's snapshot before
returning it over IPC. Concurrent reads share one scan.

Windows desktop conversation opening uses the running client's conversation route
and an existing local debugging connection. Main checks the loopback listener against the
detected App process and uses a single local App page. It sends only native
page navigation commands with a validated conversation ID. Manager does not
enable debugging or expose the connection through IPC.

Windows CLI resume uses PowerShell's `Start-Process` to start the configured
executable in its own console. The fixed command decodes the executable path,
working directory, and session ID as values.

## Alternatives considered

- Patching the installed client would couple the feature to its internal code
  and add a write to the client installation. Local records and hook events
  provide the data needed by the feature.
- Using account bindings to label sessions would misattribute work after a
  switch or when a session starts outside Manager.
- Running TypeScript directly in the client hook would add a module resolution
  dependency to the client's Node environment.

## Consequences

The app can display the last observed account and keep the session independent
of it. A client or version that does not expose an observation can still
contribute its local records. Shared App and IDE storage can leave the exact
source unresolved. Opening a workspace uses the regular runtime launcher without
provisioning the profile account.

## Verification

Workspace session tests cover transcript and SQLite reads, child-session
membership, tool output redaction, and missing metadata. Recorder tests execute
the bundled hook with isolated payloads and check the observation files it writes.
The workspace UI tests cover session selection, conversation rendering, and the
execution log.
