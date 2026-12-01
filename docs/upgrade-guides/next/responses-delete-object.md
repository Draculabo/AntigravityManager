# Upgrade guide: Read the Responses deletion result

Target version: next

## Affected users

Clients that compare the `object` field after a successful `DELETE /v1/responses/{id}` call
must recognize `"response.deleted"`.

## Required action

Update the deletion response parser to accept `"response.deleted"`. During a mixed-version
rollout, accept both values alongside `deleted: true`. Apply the change in the client.

## Data and recovery

The response field change requires no migration of stored responses or gateway settings.
If the old parser rejects a successful deletion, use GET on the response ID to check whether
it is still retained before retrying the deletion.

## Downgrade

Earlier builds use `"response"` in the deletion result and read the same stored response
format. A mixed-version client can parse either result.

## Verification

Delete a stored response using the credential that created it. The gateway returns HTTP 200
with `object: "response.deleted"` and `deleted: true`. Repeating the deletion returns HTTP 404.
See the [gateway reference](../../modules/proxy-gateway/compatibility.md#responses-requests-and-durable-history).
