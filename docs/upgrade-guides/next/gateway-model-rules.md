# Upgrade guide: Preserve gateway model restrictions

Target version: next

## Affected users

Desktop and standalone Core deployments using per-account model access,
exclusive bindings or user-token patterns must use an owner that understands
the rules. Existing exact model selections need no conversion.

## Required action

1. Pause incoming traffic before changing owners. Stop all owners and keep a
   private backup of the profile, including the token database and configuration.
2. Start one upgraded owner. Review [model access](../../modules/cloud-account/overview.md#model-access-and-bindings)
   and [user-token settings](../../modules/proxy-gateway/user-tokens.md).
3. Verify permitted and denied routes before accepting traffic.

## Data and recovery

The proxy snapshot owns account bindings. Each token's existing settings
record owns its optional patterns. These stores update independently. After
a failed edit, reload both views and verify the active owner before retrying.
Restore a matching backup only while all owners are stopped. Keep profile
backups protected as described in [security](../../security.md).

## Downgrade

Earlier versions cannot enforce these rules and may reject token records
with new fields. Do not run an older gateway against this profile while
relying on them. Return to the pre-upgrade backup with traffic stopped.
Leave restricted tokens disabled if equivalent exact rules are unavailable.

## Verification

The [controller tests](../../../src/tests/unit/gateway-user-token-model-policy.test.ts)
check public model discovery and calls. The [store tests](../../../src/tests/unit/gateway-user-token-store.test.ts)
exercise reopening and clearing patterns. The [lease tests](../../../src/tests/unit/account-lease-target-account.test.ts)
cover unavailable exclusive targets. Packaged downgrade and live provider
checks remain unverified.
