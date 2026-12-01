# Upgrade guide: Update image generation and edit requests

Target version: next

## Affected users

Clients that send `n` or `response_format: "url"` to `POST /v1/images/generations` or
`POST /v1/images/edits` may receive more images or a different result field after upgrading.

## Required action

Send `n: 1` and omit `response_format` to keep the previous single-image Base64 result.
For multiple images, send an integer `n` from 1 to 10 and read every entry in `data`.
Fewer entries can indicate partial success. For `response_format: "url"`, read
`data[].url` as a Base64 image Data URL.

## Data and recovery

No data migration is required. An invalid count returns HTTP 400 before starting
generation. A partial success can already have consumed upstream quota. Check the
returned images before requesting only the missing ones.

## Downgrade

Earlier builds return one image in `data[].b64_json` for these routes. Call the
endpoint separately for each image when using an earlier build.

## Verification

Send `n: 2` and `response_format: "url"` in JSON for generation or as multipart
form fields for editing. When both attempts succeed, the response
contains two image Data URLs. Omit both fields to verify the single-image Base64
response. See the [gateway reference](../../modules/proxy-gateway/compatibility.md#openai-image-generation-and-editing).
