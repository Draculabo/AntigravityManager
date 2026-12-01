# Agent Note: OpenAI multipart audio transcription

Status: implemented

## Problem

The HTTP route received a streaming multipart request but tried to read an
attached JSON body. A valid WAV upload failed with HTTP 500 before reaching
Google. The previous test supplied a constructed body directly to the handler.

## Decision

Read the multipart stream at the gateway boundary and bound the binary file
before converting it into an upstream inline audio part. Route omitted models
and the legacy 2.0 Flash experimental name to a currently admitted Flash model.
Use the existing Gemini account pool, deadlines and audit context to send audio
as a single text-generation request and report the selected account on success.
Resolve and validate the audio model before leasing, and validate the visible
transcript before committing account success. The same bounded retry owner handles
provider capacity errors and unusable responses. Client errors use stable JSON codes.

## Alternatives considered

Globally attaching multipart fields to the request body would also change
existing image, file and upload consumers. The audio route owns the binary
format and file limit while the gateway retains its streaming multipart parser.

## Consequences

Invalid uploads fail before choosing an account. Client cancellation follows the
existing gateway generation path. The HTTP integration uses actual multipart
uploads and exercises the provider payload through the production gateway mapper.

## Verification

On November 30, 2026, the built standalone gateway transcribed a known WAV
utterance through Google with both the implicit model and the explicit legacy
model name. Both requests returned HTTP 200 and the selected account header.
In the same isolated runtime, a missing file returned HTTP 400, an oversized file
returned HTTP 413, and the upstream audit recorded only the two valid requests.
