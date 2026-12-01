import { isEmpty, isString } from 'lodash-es';
import { Observable } from 'rxjs';

import {
  IMAGE_GENERATION_SAFETY_SETTINGS,
  resolveImageGenerationConfig,
} from '@/modules/proxy-gateway/antigravity/ImageGenerationConfig';
import { UnsupportedGeminiFinishReasonError } from '@/modules/proxy-gateway/antigravity/GeminiFinishReason';
import { UpstreamGenerationError } from '@/modules/proxy-gateway/antigravity/UpstreamGenerationError';
import { GeminiStreamCompletionError } from '../../../common/collect-gemini-stream';
import { admitGenerationProjectRecovery } from '../../../common/generation-project-recovery';
import type {
  GeminiRequest,
  GeminiResponse,
  OpenAIChatRequest,
} from '../../../common/interfaces/request-interfaces';
import { awaitRequestOperation } from '../../../common/request-cancellation';
import type { SignatureScopeContext } from '../../../common/signature-session-scope';
import { resolveOpenAIImageUrl } from '../openai-image-url';
import type { OpenAIService } from '../openai.service';
import { resolveInlineData } from '../responses/openai-responses-request';
import { classifyMissingImage, type ImageOutputFailure } from './image-output-failure';

interface GeneratedImage {
  mimeType: string;
  data: string;
}

type ImageGenerationResult =
  | { kind: 'image'; image: GeneratedImage }
  | { kind: 'missing'; code: ImageOutputFailure }
  | { kind: 'unexpected-stream' };

export async function generateOpenAIImage(
  service: Pick<OpenAIService, 'handleChatCompletions' | 'handleGeminiGenerateContent'>,
  request: OpenAIChatRequest,
  fallbackPrompt: string,
  signal: AbortSignal,
  context?: SignatureScopeContext,
): Promise<ImageGenerationResult> {
  let upstreamImageFailure: ImageOutputFailure | undefined;
  try {
    const result = await awaitRequestOperation(
      service.handleChatCompletions(
        request,
        'chat-completions',
        signal,
        undefined,
        undefined,
        context,
        (failure) => {
          upstreamImageFailure = failure;
        },
      ),
      signal,
    );
    if (result instanceof Observable) {
      return { kind: 'unexpected-stream' };
    }

    const content = result.choices?.[0]?.message?.content;
    const image = extractInlineBase64Image(isString(content) ? content : '');
    return image
      ? { kind: 'image', image }
      : { kind: 'missing', code: upstreamImageFailure ?? 'image_missing_data' };
  } catch (error) {
    if (upstreamImageFailure && isMissingImageFailure(error, upstreamImageFailure)) {
      return { kind: 'missing', code: upstreamImageFailure };
    }
    if (!admitGenerationProjectRecovery(error, signal)) {
      throw error;
    }
  }

  upstreamImageFailure = undefined;
  try {
    const { request: geminiRequest, parsedBaseModel } = buildGeminiImageRequest(
      request,
      fallbackPrompt,
    );
    const result = await awaitRequestOperation(
      service.handleGeminiGenerateContent(
        parsedBaseModel,
        geminiRequest,
        'image_gen',
        signal,
        (response) => {
          upstreamImageFailure = response && classifyMissingImage(response);
        },
      ),
      signal,
    );
    const image = extractGeminiImage(result);
    return image
      ? { kind: 'image', image }
      : { kind: 'missing', code: classifyMissingImage(result) };
  } catch (error) {
    if (upstreamImageFailure && isMissingImageFailure(error, upstreamImageFailure)) {
      return { kind: 'missing', code: upstreamImageFailure };
    }
    throw error;
  }
}

function isMissingImageFailure(error: unknown, failure: ImageOutputFailure): boolean {
  return (
    (error instanceof UpstreamGenerationError &&
      (error.code === 'empty_upstream_response' || error.code === 'empty_thinking_response')) ||
    (failure === 'image_policy_blocked' && error instanceof UnsupportedGeminiFinishReasonError) ||
    (failure === 'image_empty_response' && error instanceof GeminiStreamCompletionError)
  );
}

function extractInlineBase64Image(content: string): GeneratedImage | null {
  const pattern = /data:(?<mime>image\/[\w+.-]+);base64,(?<data>[A-Za-z0-9+/=]+)/i;
  const matched = content.match(pattern);
  if (!matched || !matched.groups) {
    return null;
  }
  return { mimeType: matched.groups.mime, data: matched.groups.data };
}

function extractGeminiImage(response: GeminiResponse): GeneratedImage | null {
  for (const part of response.candidates?.[0]?.content?.parts ?? []) {
    const mimeType = part.inlineData?.mimeType;
    if (
      part.inlineData?.data &&
      (!mimeType || (isString(mimeType) && mimeType.toLowerCase().startsWith('image/')))
    ) {
      return { mimeType: mimeType ?? 'image/jpeg', data: part.inlineData.data };
    }
    if (part.text) {
      const image = extractInlineBase64Image(part.text);
      if (image) {
        return image;
      }
    }
  }
  return null;
}

function buildGeminiImageRequest(
  request: OpenAIChatRequest,
  fallbackPrompt: string,
): { request: GeminiRequest; parsedBaseModel: string } {
  const content = request.messages.find((message) => message.role === 'user')?.content;
  const defaultText = fallbackPrompt || 'Please generate an image based on this request.';
  const textParts: string[] = [];
  const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];

  if (Array.isArray(content)) {
    for (const block of content) {
      if (block.type === 'text' && isString(block.text) && !isEmpty(block.text.trim())) {
        textParts.push(block.text);
      }
      if (block.type === 'image_url') {
        const imageUrl = resolveOpenAIImageUrl(block.image_url);
        const inlineData = resolveInlineData(imageUrl, 'image/png');
        if (inlineData) {
          parts.push({ inlineData: { mimeType: inlineData.mimeType, data: inlineData.data } });
        }
      }
    }
    if (textParts.length > 0) {
      parts.unshift({ text: textParts.join('\n') });
    }
  } else {
    parts.push({ text: isString(content) && content ? content : defaultText });
  }
  if (parts.length === 0) {
    parts.push({ text: defaultText });
  }

  const { imageConfig, parsedBaseModel } = resolveImageGenerationConfig(request.model, {
    imageSize: request.image_size,
    quality: request.quality,
    size: request.size,
  });

  return {
    parsedBaseModel,
    request: {
      contents: [{ role: 'user', parts }],
      safetySettings: [...IMAGE_GENERATION_SAFETY_SETTINGS],
      generationConfig: {
        ...(request.n === 1 ? { candidateCount: 1 } : {}),
        imageConfig,
      },
    },
  };
}
