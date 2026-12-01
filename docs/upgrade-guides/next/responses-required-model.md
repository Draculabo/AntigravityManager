# Upgrade guide: Specify a model for new Responses requests

Target version: next

## Affected users

Clients that start conversations through `POST /v1/responses` or `POST /responses` without a
`model` must update the request body.

## Required action

1. Add the intended `model` to each first-turn HTTP request. Use `"model": "gemini-3-flash"` to
   keep using the previous default.
2. For continuations, pass an owned `previous_response_id` to inherit its model, or specify
   the intended model explicitly.

## Data and recovery

Existing responses and stored history keep the same format. If a new request returns HTTP 400
because it omits its model, add the model and retry. The gateway rejects the original request
before dispatching generation.

## Downgrade

Earlier builds accept the explicit model and can read the existing response records.

## Verification

Send a new request with an explicit model, then continue with the returned ID and omit the
model. The continuation should report the same model. A new request with neither field should
return HTTP 400. See the
[Responses reference](../../modules/proxy-gateway/compatibility.md#responses-requests-and-durable-history).
