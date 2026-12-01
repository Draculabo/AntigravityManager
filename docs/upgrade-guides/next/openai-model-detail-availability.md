# Upgrade guide: Handle temporary model detail unavailability

Target version: next

## Affected users

Clients calling `GET /v1/models/{model}`, `GET /v1/model/{model}` or
`GET /v1/models/claude/{model}` may
receive HTTP 503 with `error.code: "no_available_accounts"` while the account pool
has no admitted account for the route. They may receive HTTP 502 with
`error.code: "no_quota_accounts"` when all admitted candidates have exhausted quota.

`GET /v1beta/models/{model}` returns the same HTTP status and diagnostic for each pool
condition. Gemini clients read the diagnostic from `error.gateway_error.error_code`.

## Required action

1. Handle `no_available_accounts` as temporary account unavailability.
2. Handle `no_quota_accounts` as temporary quota exhaustion. Retry detail after an
   eligible account has quota again.
3. Use the protocol's model list for catalog discovery while detail is unavailable.

## Data and recovery

The change affects HTTP responses. It requires no migration of accounts, settings or
model metadata.

## Downgrade

Earlier builds answer model detail using the directory alone. The data formats are
compatible across this change.

## Verification

With an admitted account that has quota, model detail returns HTTP 200. Exhaust
quota on all admitted candidates and verify HTTP 502. Disable the accounts and verify
HTTP 503. A request for an unknown model ID returns HTTP 404. An empty profile without
account model records still returns built-in metadata from the Claude and Gemini detail paths.
See the
[compatibility reference](../../modules/proxy-gateway/compatibility.md).
