# Proxy Gateway Documentation

The proxy-gateway module owns local API routing, upstream protocol conversion, model selection,
gateway administration and coding-tool configuration. Use these references for behavior owned by
that module; cross-cutting runtime and security contracts remain in the root-level documents.

## Current behavior

- [Gateway settings and runtime state](settings-runtime.md): manual startup choice, field patches,
  independent saves, runtime application and configuration recovery.
- [Upstream proxy setup](upstream-proxy.md): route Google/Gemini API requests through an HTTP(S) proxy.
- [Compatibility reference](compatibility.md): request, response, stream and client compatibility.
- [Account leases and playground](account-leases.md): token and project persistence, targeted account leases and in-app model playground execution.
- [Schema conversion](schema-conversion.md): schema selection, conversion limits and diagnostics.
- [Coding tool configuration](agent-tools.md): configure and recover Claude Code, Codex and
  OpenCode connections to the local gateway.
- [Security contracts](security.md): audit/Thought retention, content export, coding-tool files
  and local media access.
- [Gateway user tokens](user-tokens.md): downstream credentials, model policy, limits and usage.

## Model catalog

Gateway model discovery and desktop model selectors share the built-in catalog, retirement rules,
and alias publication rules. The desktop reads models from saved account quota snapshots. With no
model snapshots, it uses the built-in list and omits Gemini 3.6 compatibility entries. Raw model
mode shows physical account model IDs and omits aliases and the built-in list.

Quick client setup offers text models with positive quota on a healthy proxy-enabled account.
The gateway still checks account eligibility, capabilities, and the requested route when it
handles a request. Account benchmarks use the selected account's quota models when available and
fall back to the shared desktop choices otherwise.

## Acceptance and troubleshooting

- [Gateway testing](testing.md): protocol selection, Schema/signature evidence, proxy configuration
  and controller coverage.
- [Native runtime acceptance](../../testing/native-runtime.md): worker lifecycle and private capture.
- [Live agent acceptance](acceptance/live-agent.md): real client request and traffic evidence.
- [Media and thinking acceptance](acceptance/media-thinking.md): focused protocol checks for
  media and multi-turn reasoning/tool flows.
- [Proxyman setup on Windows](debugging/proxyman-setup-windows.md): install and prepare capture.
- [Proxyman debugging](debugging/proxyman.md): capture the official client and this application's
  traffic paths.

For change-to-evidence selection, use the central [testing strategy](../../testing.md). For client
settings recovery and sensitive local files, use [security and data boundaries](../../security.md).

## Streaming and diagnostics

- [Stream and tool compatibility](stream-tool-compatibility.md)
- [Inline media and thought history](inline-media-and-thought-history.md)
- [Diagnostic retention and queue pressure](diagnostic-retention.md)
