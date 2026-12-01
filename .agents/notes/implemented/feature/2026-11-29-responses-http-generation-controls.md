# Agent Note: Responses HTTP generation controls

Status: implemented

## Problem

Responses HTTP requests selected a fallback model without a model field or usable history.
The HTTP adapter also dropped candidate count, stop sequences, and top-level effort aliases.

## Decision

Require a supplied or inherited model at HTTP creation and reuse the OpenAI generation-control
normalizer for both HTTP aliases. Pass candidate count and stop sequences through the existing
Google request builder. Keep one Responses output sequence by projecting the primary candidate.
Read an indexed multi-candidate stream through its terminal usage trailer.

## Alternatives considered

A gateway-selected model would keep existing requests working while allowing an omitted field
to select a different model from the one callers intended. Publishing secondary candidates as
normal output items would combine alternative answers into one continuation history.

## Consequences

HTTP clients that relied on the implicit model need to send it explicitly. Existing owned
history still supplies the model when omitted, and stored response formats stay compatible.
The upstream model determines which candidate counts are available.

## Verification

The HTTP regression tests cover missing and inherited models, string input, reasoning aliases,
upstream generation controls and indexed candidates. Gateway Token wire tests cover output
reservation per candidate on both HTTP paths.

On November 29, 2026, an isolated build rejected a missing model with HTTP 400 and returned
HTTP 200 for both an explicit-model request and a continuation that inherited that model.
Google rejected `n: 2` for `gemini-3.8-flash-high`. The HTTP fixture covers the output when an
upstream returns multiple candidates.
