# Agent Note: Responses deletion object

Status: implemented

## Problem

The Responses deletion result used the same object discriminator as a generated response.
Clients checking the Responses deletion contract could reject a successful deletion.

## Decision

Use the deletion-specific discriminator at the HTTP controller that constructs the result.
The persistence operation continues to use the existing response ID and owner lookup.

## Alternatives considered

Negotiating the discriminator with a request header would add client configuration to a
single-field protocol correction.

## Consequences

Strict response parsers can identify the deletion result by its discriminator. Clients that
validated the former value need to update their parser.

## Verification

The HTTP regression checks the complete success payload, repeated deletion and the
existing ownership and continuation behavior.
