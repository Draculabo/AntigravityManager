# Upgrade guide: Audio transcription errors and model selection

Target version: next

## Affected users

Clients of `POST /v1/audio/transcriptions` receive JSON error bodies. Unsupported model
families fail with HTTP 400 before a provider call.

## Required action

Read `error.code` and `error.message` from the JSON response. Use an eligible Gemini Flash
model, omit `model`, or submit `whisper-1` to select the default route.

## Data and recovery

The API change requires no migration of local settings or accounts.

## Downgrade

Earlier builds may use plain-text errors and accept models that cannot transcribe audio.

## Verification

Submit a WAV file with `model=whisper-1`, then try an unsupported model and a request
without a file. See the [audio contract](../../modules/proxy-gateway/compatibility.md#openai-audio-transcription).
