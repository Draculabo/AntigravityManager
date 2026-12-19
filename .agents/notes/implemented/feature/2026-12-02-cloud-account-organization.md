# Agent Note: Cloud account groups and tags

Status: implemented

## Problem

Users with several cloud accounts need to find related accounts and safely operate on
a named group without changing the client or proxy selection policies.

## Decision

A single-account edit can set or clear a local alias. Keep it under a separate
versioned settings key because older group and tag readers reject unknown
fields. A shared write transaction preserves the other metadata on a partial
edit and deletes both keys on account removal. The desktop model sort is a
separate preference so existing built-in sort names retain their meaning.

The selected owner stores organization metadata in versioned SQLite settings keyed by
stable account ID. Each account has at most one group and a bounded list of tags.
Group identity uses a normalized name. Creating an assignment creates the grouping
view, and removing its last member removes it from the filter options. Bulk assignment
resolves all requested accounts inside one write transaction. Deletion removes the
account's metadata in the same transaction as the account.

The selected owner exposes the fields in its organized account list. Private account list
and organization requests bypass local and remote IPC traffic capture.

## Alternatives considered

- Dedicated group and membership tables would add schema migration for a grouping name
  without an independent lifecycle.
- Renderer storage would scope assignments to a window and miss standalone account deletion.

## Consequences

Existing profiles need no migration. Older releases ignore the organization settings.
Account credential exports keep their existing format. The packaged Desktop and Core
must use matching releases to read and update organization through the selected owner.

## Verification

The organization storage tests cover alias creation, clearing, preservation
across tag removal and deletion in embedded and standalone modes. The list
filter tests combine normalized alias search with health and window sorting.

Owner tests cover the embedded router and the standalone management socket with SQLite.
List tests exercise combined filters and renderer tests exercise editing selected accounts.
