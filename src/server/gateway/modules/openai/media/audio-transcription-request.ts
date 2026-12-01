import type { FastifyRequest } from 'fastify';
import { extname } from 'node:path';
import type { GeminiInlineData } from '../../../common/interfaces/request-interfaces';
import { OPENAI_INPUT_AUDIO_BYTES_LIMIT } from '../chat/openai-input-audio';
import { AudioTranscriptionInputError } from './audio-transcription-compat';

const audioMimeByExtension = new Map([
  ['.mp3', 'audio/mpeg'],
  ['.mpeg', 'audio/mpeg'],
  ['.mpga', 'audio/mpeg'],
  ['.wav', 'audio/wav'],
  ['.m4a', 'audio/mp4'],
  ['.mp4', 'audio/mp4'],
  ['.ogg', 'audio/ogg'],
  ['.oga', 'audio/ogg'],
  ['.opus', 'audio/ogg'],
  ['.flac', 'audio/flac'],
  ['.aiff', 'audio/aiff'],
  ['.aif', 'audio/aiff'],
  ['.webm', 'audio/webm'],
]);
const sizeError = 'Audio file exceeds the 15 MiB limit';

export async function parseAudioTranscriptionRequest(request: FastifyRequest): Promise<{
  audio: GeminiInlineData;
  model?: string;
  prompt?: string;
}> {
  if (!request.isMultipart()) {
    throw new AudioTranscriptionInputError(
      'invalid_multipart',
      'Expected a multipart/form-data request',
    );
  }

  let audio: GeminiInlineData | undefined;
  let model: string | undefined;
  let prompt: string | undefined;
  try {
    for await (const part of request.parts({
      limits: { fileSize: OPENAI_INPUT_AUDIO_BYTES_LIMIT + 1, fieldSize: 64 * 1024 },
    })) {
      if (part.type === 'file') {
        if (part.fieldname !== 'file') {
          part.file.resume();
          continue;
        }
        if (!part.filename) {
          part.file.resume();
          throw new AudioTranscriptionInputError('missing_filename', 'Missing audio filename');
        }
        const mimeType = audioMimeByExtension.get(extname(part.filename).toLowerCase());
        if (!mimeType) {
          part.file.resume();
          throw new AudioTranscriptionInputError(
            'unsupported_audio_format',
            'Unsupported audio format',
          );
        }
        const bytes = await part.toBuffer();
        if (part.file.truncated || bytes.length > OPENAI_INPUT_AUDIO_BYTES_LIMIT) {
          throw new AudioTranscriptionInputError('audio_too_large', sizeError);
        }
        if (bytes.length === 0) {
          throw new AudioTranscriptionInputError('invalid_file', 'Audio file is empty');
        }
        audio = { mimeType, data: bytes.toString('base64') };
      } else if (part.fieldname === 'file') {
        throw new AudioTranscriptionInputError('missing_filename', 'Missing audio filename');
      } else if (part.fieldname === 'model' || part.fieldname === 'prompt') {
        if (part.valueTruncated || typeof part.value !== 'string') {
          throw new AudioTranscriptionInputError(
            'invalid_multipart',
            `Invalid ${part.fieldname} field`,
          );
        }
        if (part.fieldname === 'model') {
          model = part.value;
        } else if (part.value.trim()) {
          prompt = part.value;
        }
      }
    }
  } catch (error) {
    if (error instanceof AudioTranscriptionInputError) {
      throw error;
    }
    if (error instanceof request.server.multipartErrors.RequestFileTooLargeError) {
      throw new AudioTranscriptionInputError('audio_too_large', sizeError);
    }
    throw new AudioTranscriptionInputError('invalid_multipart', 'Invalid multipart request');
  }
  if (!audio) {
    throw new AudioTranscriptionInputError('missing_file', 'Missing audio file');
  }
  return { audio, model, prompt };
}
