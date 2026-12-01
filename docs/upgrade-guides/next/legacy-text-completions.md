# Upgrade guide: Update Legacy Completions clients

Target version: next

## Affected users

Clients calling `POST /v1/completions` on earlier builds may omit `model` or parse streamed
results as Chat Completion deltas. Update those clients before upgrading.

## Required action

1. Include the previously intended model in the JSON body. Use `"model": "gemini-3-flash"`
   to keep the previous default.
2. In streaming clients, read `choices[].text` from `text_completion` events. Finish the
   stream when it sends `data: [DONE]`.

These changes are in the calling client. The gateway needs no separate migration step.

## Data and recovery

Files, gateway configuration and existing records are unaffected. A request missing `model`
returns HTTP 400 before generation. Add the model and retry.

## Downgrade

The route creates no new persistent format. When returning to an earlier build, use the earlier
client's stream parser if it expects Chat Completion deltas.

## Verification

Send a request with an explicit model, then repeat it with `stream: true`. Verify that the JSON
and SSE results expose `choices[].text`. Omitting the model returns HTTP 400. The
[gateway reference](../../modules/proxy-gateway/compatibility.md#legacy-openai-text-completions)
lists the accepted legacy generation controls.
