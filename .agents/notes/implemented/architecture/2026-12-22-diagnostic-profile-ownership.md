# Agent Note: Diagnostic profile ownership

Status: implemented

## Problem

Changing the diagnostic output directory could select a second ownership endpoint while two processes still shared the same profile.

## Decision

Desktop and standalone Core claim the endpoint derived from the profile before opening storage. Diagnostic runs isolate their home directory and Electron user data together.

## Alternatives considered

An Electron instance lock does not cover standalone Core. A second diagnostic endpoint cannot enforce exclusion for the original profile.

## Consequences

Parallel diagnostic runs need distinct profile homes. Existing owner conflict handling and recovery remain unchanged. Reverting the diagnostic launch setup requires checking profile isolation first.

## Verification

Run the profile lease tests and launch the packaged desktop with an isolated home, diagnostic directory and alternate endpoint. Verify that its PID owns only the default profile endpoint.
