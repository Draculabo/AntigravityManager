# Upgrade guide: Preserve model priorities when switching versions

Target version: next

## Affected users

Desktop and standalone Core profiles created before per-model account priorities
upgrade automatically on all platforms. Users who save overrides and later open
the same profile in an older version should protect those settings before switching.

## Required action

1. Stop the desktop application and any standalone Core using the profile.
2. Make a private backup of the complete profile before switching versions.
   Follow the [profile protection guidance](../../security.md).
3. Start a single owner. Check the account list and reopen the account proxy
   settings. Existing accounts initially have no model overrides.

## Data and recovery

The [account migration](../../../.agents/notes/implemented/feature/2026-12-15-model-priorities.md)
adds a nullable column in a transaction. A migration failure rolls back the
schema change. If startup fails, retain the failed profile for local diagnosis.
Stop all owners before restoring a known-good backup. Restart the matching
version and check account settings. Restoration replaces later profile changes.
Profile backups contain sensitive account data.

## Downgrade

An older client ignores the additional column and can lose overrides when it
replaces an account. Keep the upgraded backup separate and use a pre-upgrade
profile for the older client. Return to the new version with its own stopped-owner
backup to recover saved rules.

## Verification

Save a model override, reopen the dialog and check the saved value. Disable and
re-enable the account proxy and verify the rule remains. See the
[account reference](../../modules/cloud-account/overview.md) and
[routing tests](../../../src/tests/unit/cloud-account-routing.test.ts).
The migration and persistence checks used temporary databases. Restoring a
production profile and downgrading a packaged application remain unverified.
