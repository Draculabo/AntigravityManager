# Agent Note: OpenAI image generation output

Status: implemented

## Problem

The image generation and edit endpoints accepted requests carrying an image count
and output format but always generated a single Base64 result.

## Decision

Start one scheduled upstream operation per requested image. Each operation keeps its
own retries, deadline and project-recovery budget, and the incoming request owns
cancellation for every operation. Return successful images together and refresh
quota once when at least one image succeeds. Cap the image count at ten to bound
the number of upstream operations a single HTTP request may start.

Both JSON generation and multipart editing apply the same count limit and use
the same image executor. Encode the result as a Data URL at the HTTP response
boundary when the caller requests that representation. The existing image
diagnostics redact inline data.

## Alternatives considered

A single upstream call with multiple candidates leaves the result count subject to
the selected model's support for multiple candidates. Independent calls use the
existing image scheduler and allow successful images to survive a sibling failure.

## Consequences

Multiple images may consume quota independently. A partially successful request
returns the completed images. See the
[upgrade guide](../../../../docs/upgrade-guides/next/image-generation-output.md).

## Verification

The HTTP integration exercises JSON generation and multipart editing with a controlled
upstream transport and checks overlapping calls, one candidate per call, mixed
outcomes, the default Base64 result, and URL responses with their MIME types.

On November 30, 2026, the locally built gateway sent two real Google generation calls,
both of which returned HTTP 403 on the first account. The alternate account returned
two JPEG Data URLs in one HTTP 200 response and one JPEG in the default Base64 format
on a separate request. The isolated gateway audit recorded three successful upstream
calls and two upstream rejections.

The live multipart edit check also returned HTTP 200 with two JPEG Data URLs on
the alternate account after the first account returned HTTP 403. A separate edit
without either output control returned one JPEG in `data[].b64_json`.
