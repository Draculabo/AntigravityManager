# Agent Note: Tag-driven fork releases and baked repository update feeds

Status: implemented

## Problem

Fork maintainers publishing releases by pushing SemVer tags (`vX.Y.Z`) could not deliver in-app updates because update feeds, release-note requests, external URL allowlists, and packaging metadata hardcoded `Draculabo/AntigravityManager`, and pushing a tag only attached release assets without creating the release or publishing the Windows `release-updates` feed branch. In addition, desktop clients only checked for updates once at startup and could drop forced `downloaded` transitions if the window was minimized to the tray at completion.

## Decision

1. Centralize GitHub repository resolution in [githubRepository.ts](../../../../src/shared/packaging/githubRepository.ts), defaulting to `GMIOS25/AntigravityManager` and accepting build-time overrides via `AGM_GITHUB_REPOSITORY` or CI `GITHUB_REPOSITORY`. Inject `AGM_REPOSITORY_BUILD_CONFIG` into Vite main and renderer builds and use the same resolver in Forge, electron-builder, NSIS packaging, and updater metadata scripts while keeping `appId`, `executableName`, `PACKAGE_ID`, and license attribution unchanged for in-place Windows upgrades.
2. Add [periodicUpdateScheduler.ts](../../../../src/modules/app-shell/update/periodicUpdateScheduler.ts) to run single-flight background update checks every four hours while the packaged app is running, skip checks once an installer is ready, and preserve `force: true` state transitions in the hidden-window notification buffer.
3. Add [Tag Release](../../../../.github/workflows/tag-release.yml) and [publish-tag-release.mjs](../../../../scripts/release/publish-tag-release.mjs) so pushing `vX.Y.Z` builds all six targets through [Publish Release](../../../../.github/workflows/publish.yaml), validates asset checksums before publishing a verified GitHub Release with `GITHUB_TOKEN`, and updates the `release-updates` branch for stable releases. Commits containing an `AGM-Release-Candidate:` trailer are skipped by the tag workflow so [Release](../../../../.github/workflows/release.yml) does not trigger duplicate builds.

This supplements [Windows installer-specific automatic updates](../architecture/2026-09-27-windows-dual-updater.md) and [Publish verified release assets with the release notes](../process/2026-11-16-release-publication-gate.md) without replacing their dual Squirrel/NSIS routing or managed-release contracts.

## Alternatives considered

- Reading `GITHUB_REPOSITORY` at runtime inside Electron was rejected because user environment variables could redirect an installed client's update feed.
- Adding `update-distribution` directly to [Publish Release](../../../../.github/workflows/publish.yaml) was rejected because that reusable workflow is also used for dry runs and manual attachment repairs.
- Changing `appId` or `PACKAGE_ID` per fork was rejected because existing Windows installations would not upgrade in place.

## Consequences

- Existing users running builds packaged before this change must update manually once to a build containing the fork's baked repository URL; subsequent stable tag pushes update automatically inside the app.
- Fork builds on GitHub Actions automatically target the fork's own `GITHUB_REPOSITORY` without source edits, while local builds default to `GMIOS25/AntigravityManager` unless `AGM_GITHUB_REPOSITORY` is set.
- Stable tag pushes require GitHub Actions workflow write permissions (`contents: write`) to publish releases and push the `release-updates` branch.

## Verification

- Vitest unit tests verify slug validation, build-time override precedence, baked runtime isolation, periodic scheduling, hidden-window forced-state buffering, and updated update/release-note URL policies.
- Node test suites verify `planTagRelease`, `ensureTagDraftRelease`, Windows feed generation, and `tag-release.yml` workflow structure.
- Six-target CI tag push packaging and live Windows A-to-B auto-upgrade remain environment-dependent checks to confirm on GitHub Actions after pushing a tag.
