# Agent Note: Antigravity generation request boundary

Status: implemented
Date: 2026-11-18

## Problem

OpenAI Chat constructed a `ClaudeRequest` to send a Google generation request. The builder
read the caller's protocol from metadata to select sampling and stop defaults, and OpenAI schema
preparation inherited its types from the Claude request.

## Decision

The OpenAI and Anthropic adapters map their request fields and defaults into a shared
`AntigravityGenerationInput`. The schema preflight stays before account selection. The request
builder takes the resolved attempt values separately, including the project and model used to
restore signatures. Anthropic count and Claude-family warmup use the same Anthropic adapter.

## Alternatives considered

A direct OpenAI-to-Google mapper would duplicate content assembly, tool association, and
signature restoration. A gateway-wide protocol model would require agreement on response,
streaming, and provider capabilities beyond this request-building decision.

## Consequences

The generation input can change with the needs of the Antigravity builder. Client DTOs and
defaults remain owned by their respective adapters. Prepared schemas can be reused across attempts
while project and model selection are evaluated for the current attempt.
The OpenAI adapter leaves absent sampling controls to the upstream model. The DSH route
omits unset fields and forwards explicit values, including zero temperature.

The Gemini tool schema projection drops `patternProperties` recursively. Google rejects that
keyword in the internal function schema. Client-side tool argument validation retains its
original schema.

Native Gemini can use a gateway credential bound at issuance to one account. Authenticated
request context carries the binding into generation and token counting. The existing account
lease enforces availability and eligibility within that binding, including retries.
Quota recovery applies the same scope before selecting an account to probe.

The Antigravity CLI connection owner accepts an explicitly approved account from local owner
configuration. It checks the credential scope again before writing the native launcher. The
generic Manager credential cannot authorize this operation because it has no account binding.
The gateway records the coding tool from the registered HTTP path before rewriting it.
Hermes and OpenClaw apply explicit tool-choice settings on both the initial send and
project fallback. Other chat routes retain the shared mapper's tool configuration.

The shared `AntigravityGenerationExecutor` normalizes Google-bound generation history for all
four public protocol adapters before transport and recovery capture. It canonicalizes supported
call IDs, groups adjacent unsigned tool-call and result-only turns, folds plain commentary between
a call and its result, changes result-only roles for the target model family, and adds a
continuation primer only for a leading model tool call. Tool results retain the `response.result`
shape verified by offline tool-loop tests. Wire-level verification remains pending.

The same boundary rewrites known Pi, OpenCode, DSH and Codex prompt fingerprints in
unprotected text and function tool descriptions. Signed/thought parts, fenced code, quoted text
and explicit examples remain unchanged. Matching inline code spans can still be rewritten.
Function names and parameter schemas are untouched. `codemode` scanning is bounded to 20,000
prompt characters and a separate 20,000 characters of tool descriptions.

## Verification

The [Chat and Responses HTTP fixtures](../../../../src/tests/unit/chat-responses-compatibility-http.test.ts)
inspect outbound tools, paired results, and structured generation settings. The
[signature roundtrip tests](../../../../src/tests/unit/proxy-signature-roundtrip.test.ts) exercise
continuation through both protocol services. The focused retry, Responses WebSocket, Batch,
Anthropic count, and warmup suites cover additional consumers of the request path.
The offline [shared request-normalizer tests](../../../../src/tests/unit/gemini-request-normalizer.test.ts)
and [generation-history admission tests](../../../../src/tests/unit/generation-history-admission.test.ts)
cover the history and prompt transformations without contacting Google.
The initial Node 24.22.0 focused run passed 88 tests across five files. After narrowing the
model-role result admission check, the same five-file run passed 89 tests under the available
Node 26 runtime; `tsc --noEmit`, targeted Prettier checks and `git diff --check` passed.
The standalone Agent contract validator passed. Its temporary-fixture test suite could not run in
this host because `os.tmpdir()` resolved to an overlong Codex sandbox path.
