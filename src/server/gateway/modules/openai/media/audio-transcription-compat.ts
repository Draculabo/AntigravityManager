import { HttpException, HttpStatus } from '@nestjs/common';
import type { GeminiResponse } from '../../../common/interfaces/request-interfaces';
import { UpstreamRequestError } from '../../../common/exceptions/upstream-request.exception';

export const DEFAULT_AUDIO_TRANSCRIPTION_MODEL = 'gemini-3.8-flash-high';

export const AUDIO_TRANSCRIPTION_ALIASES = new Set([
  'whisper-1',
  'gpt-4o-transcribe',
  'gpt-4o-mini-transcribe',
  'gemini-2.0-flash-exp',
]);

type AudioInputErrorCode =
  | 'invalid_multipart'
  | 'invalid_file'
  | 'missing_file'
  | 'missing_filename'
  | 'unsupported_audio_format'
  | 'audio_too_large'
  | 'model_not_supported';

export class AudioTranscriptionInputError extends HttpException {
  constructor(
    readonly code: AudioInputErrorCode,
    message: string,
  ) {
    super(
      message,
      code === 'audio_too_large' ? HttpStatus.PAYLOAD_TOO_LARGE : HttpStatus.BAD_REQUEST,
    );
  }
}

export function assertAudioTranscriptionModel(model: string): void {
  const id = model.toLowerCase();
  if (!id.startsWith('gemini-') || !id.includes('flash') || /-lite|image|imagen/u.test(id)) {
    throw new AudioTranscriptionInputError(
      'model_not_supported',
      'Audio transcription requires an audio-capable Gemini Flash model. Use whisper-1 or an eligible Gemini Flash model.',
    );
  }
}

const audioRefusals = [
  'please provide me with the audio',
  'please provide the audio',
  'please upload the audio',
  'provide an audio file',
  'i do not have access to external files or recordings',
  'i cannot hear or access the audio',
];

export function readAudioTranscript(response: GeminiResponse): string {
  const text = (response.candidates?.[0]?.content?.parts ?? [])
    .filter((part) => part.thought !== true)
    .map((part) => part.text ?? '')
    .join('')
    .trim();
  if (
    !text ||
    (text.length < 320 && audioRefusals.some((phrase) => text.toLowerCase().includes(phrase)))
  ) {
    throw new UpstreamRequestError({
      status: 502,
      message: 'Upstream returned no usable transcription.',
    });
  }
  return text;
}
