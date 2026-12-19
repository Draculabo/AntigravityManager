# Upgrade guide: Read structured streaming output

Target version: next

## Affected users

This affects clients on all platforms that required literal Markdown fences or
immediate first-text delivery for structured Chat or Responses output in 0.36.0
and earlier. Ordinary text clients can upgrade normally.

## Required action

1. Before upgrading, allow both plain JSON and one enclosing Markdown fence.
   Concatenate text deltas before parsing. No application shutdown is needed for this change.
2. After upgrading, let the stream reach its terminal event before treating
   the result as complete. A possible fenced JSON answer may arrive in one delta.
   Request ordinary text when the Markdown itself is the desired content.

## Data and recovery

No stored data needs migration or backup. A partial answer may still contain
the original fence. Check the terminal status before retrying a failed operation.

## Downgrade

No data restoration is required. Older versions can emit literal fences again.

## Verification

The [HTTP tests](../../../src/tests/unit/chat-responses-compatibility-http.test.ts)
on Windows covered split fences, malformed JSON, ordinary text and interrupted Chat
output. Live providers and other platforms were not tested.
See the [normalizer](../../../src/server/gateway/modules/openai/openai-structured-output.ts)
and [gateway contract](../../modules/proxy-gateway/compatibility.md).
