# Agent Note: Cloud account transfer and automatic switch scope

Status: implemented

## Problem

Users with multiple managed accounts need to choose which accounts to export or permit automatic
client switching to use. A file import can take time with no visible count of completed entries.

## Decision

Selected export passes a bounded list of stable account IDs to the account owner after the user
chooses an output file in Electron main. The owner requires every selected ID to exist before
writing. File import progress is an active operation keyed by a random UUID. The owner publishes
counts without account identities, file paths, or credential material. It releases the progress
record on completion and on failure.

Automatic switching keeps the account scope in a feature-owned setting. The same selected scope
limits the account considered for switching and its candidate replacements. An absent setting
preserves the version before this feature. A selected scope with no matching account skips the
switch.

## Alternatives considered

- Transferring serialized account records into the renderer would widen access to credentials.
- A single process-wide progress value could show another import's state.
- Reusing the gateway enablement flag would mix separate client and gateway policies.

## Consequences

The transfer document and SQLite schema stay compatible. Older releases ignore the account scope
setting. Use matching desktop and standalone Core builds. See the [upgrade guide](../../../../docs/upgrade-guides/next/desktop-core-project-id.md).

## Verification

The file owner tests cover selected output and progress across the embedded and standalone
owners. The automatic switch tests cover behavior inside and outside a selected scope.
