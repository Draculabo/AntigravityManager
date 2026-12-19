# Agent Note: Coding Tool Configuration

Status: implemented

Claude Code, Codex, OpenCode, Hermes, OpenClaw and DSH configuration join the selected gateway owner.

## Problem

OpenCode configuration exists, but Claude and Codex require manually maintained client settings.
The desktop and standalone core must own the same operations without exposing connection keys
or replacing existing client login and permission settings.

## Decision

The proxy feature owns Claude/Codex codecs, serialized file operations and typed RPC. The CLI
owns terminal commands. A shared card frame displays saved configuration separately from live
verification. Existing JSONC editing handles Claude; the maintained `smol-toml` dependency owns
Codex parsing and serialization. Original file text is backed up before writing and retained for
an exact full restore. Removal restores only owned fields, preserving unrelated later edits.

Codex uses a custom Responses provider with static authorization headers and leaves `auth.json`
alone. Its hard-coded automatic-review model requires an additive gateway route. Explicit routes
are preserved; a disabled route fails setup. Shutdown drains admitted tool work before closing
the configuration queue needed by that route.

Hermes YAML and OpenClaw JSONC operations own fields and restore only unchanged owned values.
Default activation is explicit. OpenClaw always sets `models.mode` to `merge` while connected and
restores the prior value on removal. Its v2 profile adds `antigravity-manager/*` when the allow list
is absent or empty; unrelated entries remain user-owned. The provider infers model metadata from
model names and uses defaults for unknown IDs. DSH uses the uniquely identified profile
adapter, its native version-1 credential-reference contract and native writer locks. Manager accepts the packaged
profile's explicit `dsh-base` dependency because the native credentials plugin is inherited from
that bundle and may be absent in both user patch files. Preview binds that declaration and the
root patch alongside the profile and credential snapshots. Unknown or redirected stores fail
closed. Preview results never contain raw client files or credentials.

Independent connection profiles keep configuration metadata in a version-1 catalog under the
selected owner's data directory. Credential snapshots use per-profile OS keyring entries.
Receipts, first backups and the pending native-write journal can contain prior secrets, so an
AES-GCM envelope protects them with a separate random key held by the same native keyring.
A missing key or invalid encrypted envelope fails closed without a plaintext fallback or reset.
The native client still receives its required credential fields; DSH receives references backed
by its native store. This does not add gateway authentication keys or a second account product.

Profile revisions guard edits and deletion. Preview hashes bind profile metadata, credential and
native-file ownership snapshots. The catalog journal distinguishes exact before and after native
bytes following interruption; unknown bytes require inspection. Native provider IDs are unique
where supported. Single-active clients require explicit activation while saved profiles remain
independent. Global selection ownership prevents one profile's removal from replacing another's
current default. Shutdown closes and drains both the profile owner and individual client owners.

Grok Build stores gateway models under profile-specific aliases. Each alias sends the original
gateway model ID over Responses. A single active profile owns the shared default model for the
user's config file, so switching connections can restore the previous default with the same receipt
as the managed model entries.

Droid owns only the custom-model entries for its connection profile, preserving unrelated entries.
Antigravity CLI uses Google's documented Gemini-compatible endpoint configuration. Manager owns the
JSON provider selection, including `security.auth.selectedType: gemini-api-key`, and a private Node
launcher for the gateway connection. Both edits use
the connection profile journal. The launcher applies the endpoint and key only to its child
process. The regular installation and the account sign-in remain available for ordinary use.
The CLI requires a registered custom model alias to resolve gateway model IDs. The settings file
holds the model entries, and the launcher selects the connection's alias without changing the
user's saved model selection. Disconnect restores owned leaves and removes only empty parent maps
created by the connection; legacy receipts default that parent list to empty. The endpoint comes
from the launcher's environment.

OpenCode's optional account export retains a private first backup or records that the account
file did not exist. Disconnect restores the recorded baseline. A gateway-only connection can
leave an existing, unowned account file in place.

## Alternatives considered

- Giving each coding tool its own HTTP controller duplicates gateway policies. The URL prefix
  instead resolves to the standard Chat and model controllers before route dispatch. The client
  prefix is useful for traffic attribution and can be chosen by any caller. The authentication
  guard continues to make credential, model and budget decisions.
- Desktop and Core require a matching owner contract before configuring a scoped address. The
  older Core can still receive a verified shutdown request during owner replacement.

- Hand-written TOML editing requires owning TOML syntax and table placement. Rejected in favor
  of the dependency requested by the user.
- AST-assisted editing still requires a custom mutation layer. A WASM editor probe could edit
  nested tables but failed the root `model` path. Neither experimental dependency remains.
- Rewriting Codex authentication or Claude onboarding changes working business flows. Rejected.
- Redacting original backups loses exact credentials needed to restore another provider.
  Original backups remain private and owner-local instead of crossing RPC.

- Keeping all original configuration and receipts in native keyring entries exceeds native entry
  size limits. The bounded catalog therefore holds only encrypted recovery content and non-secret
  profile metadata; its encryption key stays in the existing native credential owner.
- Adding random proxy credentials would change gateway authentication. Profiles snapshot keys
  from existing owners or supported client configuration instead.
- Reusing one fixed provider ID for all profiles creates overwrite and cleanup conflicts. Distinct
  provider IDs or an explicit single-active selection slot match the actual client contract.

## Consequences

Codex formatting changes and comments disappear during edits; complete restore recovers their
original text. Backup policy and user confirmation make this trade-off visible. Local client
settings and backups can contain credentials and must stay private. Routing and client writes
are separate durable operations, so an additive route may remain after a failed client write or
client restore. Installation detection and saved settings do not certify live requests.

## Verification

Owning file tests exercise JSONC/TOML edits, invalid-file rejection, exact restore, owned-field
removal, backup/write failures, RPC secret projection and configuration-path overrides. CLI,
component, selected-owner and configuration-queue tests cover the runtime contracts. Build and
live client evidence are recorded separately; no mocked test is treated as upstream acceptance.
Current operations and risks are documented in
[the feature reference](../../../../docs/modules/proxy-gateway/agent-tools.md).

The new catalog admits at most 128 profiles and 1 MiB. Native keyring entries use the existing
Antigravity Manager service and profile-specific accounts. Recovery content is not portable by
copying the catalog alone. Keep the original OS-user keyring with it; never delete that keyring
as a configuration repair. Existing individual tool backups retain their own established policy.
No migration rewrites an earlier catalog or client format. Current recovery and supported-format
limits are described in the feature reference.

The 2026-11-07 client/profile implementation and independent semantic reviews are source-only.
Earlier test results above predate the changed contracts. The user explicitly deferred tests,
test edits, type checking, lint, builds, formatting, check scripts, browser validation, real
keyrings and client profiles. Native lock behavior, keyring availability, interrupted recovery,
platform permissions and real client/provider interoperability remain unverified for this snapshot.
