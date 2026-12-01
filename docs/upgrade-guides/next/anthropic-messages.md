# Upgrade guide: Move Anthropic Text Completions clients to Messages

Target version: next

## Affected users

Clients that call `POST /v1/complete` on an earlier gateway build must migrate to
`POST /v1/messages`. Clients that already use Messages can upgrade normally.

## Required action

1. Change the request path to `/v1/messages` and keep the model and gateway authentication.
2. Replace `prompt` with a `messages` array. Convert each `Human:` and `Assistant:` turn to a
   message with role `user` and `assistant` respectively. For a plain prompt, send a single
   `user` message.
3. Rename `max_tokens_to_sample` to `max_tokens` and read the returned text from the text blocks
   in `content` in order.

## Data and recovery

No gateway configuration, stored data, or backup format changes. If the client receives HTTP
404 from the old path after upgrading, update the calling client and retry on the Messages path.

## Downgrade

A build that previously exposed the old path can serve it again after downgrade. No data
restoration is required for this change.

## Verification

Send a short Messages request with a model available in the gateway account pool and verify that
the HTTP 200 response contains a text block in `content`. The
[gateway route test](../../../src/tests/unit/gateway-endpoint-coverage.test.ts) checks that a
request to the retired path returns HTTP 404. See the
[gateway implementation](../../../src/server/gateway/modules/anthropic/anthropic.controller.ts)
for the Messages and token-counting endpoints.
