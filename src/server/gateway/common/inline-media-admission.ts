import { z } from 'zod';
import { BadRequestException } from '@nestjs/common';
import type {
  AnthropicChatRequest,
  AnthropicContent,
  OpenAIChatRequest,
  OpenAIContentPart,
  GeminiRequest,
  GeminiPart,
} from './interfaces/request-interfaces';
import { validatedImageMimeType } from './image-content-validation';
import {
  normalizeMimeType,
  resolveEffectiveMimeType,
  sniffMimeType,
} from '../modules/files/file-mime-sniff';
import { validateInputImageLimits } from '../modules/openai/media/image-input-validation';
import { resolveOpenAIVideoUrl } from '../modules/openai/chat/openai-video-url';
import { isM4aContainer } from '../modules/openai/chat/openai-input-audio';
import {
  extractToolResultImages,
  MARKDOWN_BASE64_IMAGE_PATTERN,
} from '../../../modules/proxy-gateway/antigravity/MarkdownImageParts';
import { hasExplicitAssistantSignature } from '../../../modules/proxy-gateway/antigravity/signed-assistant-history';

type MediaKind = 'image' | 'document' | 'audio' | 'video';
interface ImageBudget {
  count: number;
  bytes: number;
  countPngBySize?: true;
}
interface InlineSource {
  media_type: string;
  data: string;
}

function admitImageSize(bytes: number, images: ImageBudget): void {
  try {
    validateInputImageLimits(images.count + 1, bytes, images.bytes + bytes);
  } catch (error) {
    throw new BadRequestException(
      error instanceof Error ? error.message : 'Invalid inline image size',
    );
  }
  images.count += 1;
  images.bytes += bytes;
}

function admitToolResultText(text: string, images: ImageBudget) {
  const extracted = extractToolResultImages(text);
  for (const { inlineData } of extracted.media) {
    const padding = inlineData.data.endsWith('==') ? 2 : inlineData.data.endsWith('=') ? 1 : 0;
    // Extraction already validated the bytes; this request owner applies the aggregate budget.
    admitImageSize((inlineData.data.length / 4) * 3 - padding, images);
  }
  return extracted;
}

function openAIToolText(
  text: string,
  images: ImageBudget,
  original?: OpenAIContentPart,
): OpenAIContentPart[] {
  const extracted = admitToolResultText(text, images);
  return [
    { ...original, type: 'text', text: extracted.text },
    ...extracted.media.map(
      ({ inlineData }): OpenAIContentPart => ({
        type: 'image_url',
        image_url: { url: `data:${inlineData.mimeType};base64,${inlineData.data}` },
      }),
    ),
  ];
}

/** Admission runs before leasing. Media bytes never enter error messages or diagnostic logs. */
function normalizeInlineSource(
  source: InlineSource,
  kind: MediaKind,
  images: ImageBudget,
  countPngBySize = false,
): InlineSource {
  const mime = normalizeMimeType(source.media_type);
  if (
    !mime ||
    !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/u.test(mime) ||
    (kind !== 'document' && !mime.startsWith(`${kind}/`))
  ) {
    throw new BadRequestException(
      `Inline ${kind} must declare a valid ${kind === 'document' ? 'document' : kind} MIME type`,
    );
  }
  const encoded = kind === 'image' ? source.data.replace(/[\r\n]+/gu, '') : source.data;
  if (!encoded || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded)) {
    throw new BadRequestException(`Inline ${kind} contains empty or invalid base64 data`);
  }
  // Check the encoded size before allocating a decoded image buffer.
  if (kind === 'image' || mime.startsWith('image/')) {
    const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
    const bytes = (encoded.length / 4) * 3 - padding;
    admitImageSize(bytes, images);
  }
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length === 0 || bytes.toString('base64') !== encoded) {
    throw new BadRequestException(`Inline ${kind} contains invalid base64 data`);
  }
  if (countPngBySize && mime === 'image/png') {
    return { data: encoded, media_type: mime };
  }
  const sniffed = sniffMimeType(bytes);
  if (kind === 'image' || mime.startsWith('image/') || sniffed?.startsWith('image/')) {
    try {
      const imageMime = validatedImageMimeType(bytes);
      if (kind !== 'image' && !(kind === 'document' && mime.startsWith('image/'))) {
        throw new Error(`Inline ${kind} content does not match its declared media family`);
      }
      return { data: encoded, media_type: imageMime };
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Invalid image');
    }
  }
  if (sniffed && kind !== 'document' && !sniffed.startsWith(`${kind}/`)) {
    // M4A shares the MP4 container signature; preserve an explicitly declared audio container.
    if (
      !(
        kind === 'audio' &&
        mime === 'audio/mp4' &&
        sniffed === 'video/mp4' &&
        isM4aContainer(bytes)
      )
    ) {
      throw new BadRequestException(
        `Inline ${kind} content does not match its declared media family`,
      );
    }
  }
  if (
    sniffed &&
    kind === 'document' &&
    mime.split('/')[0] !== sniffed.split('/')[0] &&
    resolveEffectiveMimeType(mime, sniffed) !== mime
  ) {
    throw new BadRequestException(
      'Inline document content does not match its declared media family',
    );
  }
  return {
    data: encoded,
    media_type:
      kind === 'audio' && sniffed === 'video/mp4' ? mime : resolveEffectiveMimeType(mime, sniffed),
  };
}

function normalizeDataUrl(
  url: string,
  kind: Exclude<MediaKind, 'document'>,
  images: ImageBudget,
): string {
  const parsed = /^data:([^;,]+)(?:;[^;,]+)*;base64,([\s\S]*)$/iu.exec(url.trim());
  if (!parsed) {
    throw new BadRequestException(`Inline ${kind} must be a base64 data URL`);
  }
  const source = normalizeInlineSource({ media_type: parsed[1], data: parsed[2] }, kind, images);
  return `data:${source.media_type};base64,${source.data}`;
}

function normalizeOpenAIPart(
  part: OpenAIContentPart,
  images: ImageBudget,
  restoresMarkdown: boolean,
): OpenAIContentPart {
  if (part.type === 'text' && part.text && restoresMarkdown) {
    return { ...part, text: normalizeMarkdownImages(part.text, images) };
  }
  if (part.type === 'image_url') {
    const value = part.image_url;
    const url = typeof value === 'string' ? value : value?.url;
    if (url && /^data:/iu.test(url.trim())) {
      const normalized = normalizeDataUrl(url, 'image', images);
      return {
        ...part,
        image_url: typeof value === 'string' ? normalized : { ...value, url: normalized },
      };
    }
  }
  if (part.type === 'audio_url' && part.audio_url && /^data:/iu.test(part.audio_url.url.trim())) {
    return {
      ...part,
      audio_url: { ...part.audio_url, url: normalizeDataUrl(part.audio_url.url, 'audio', images) },
    };
  }
  if (part.type === 'video_url') {
    if (part.video_url && /^data:/iu.test(part.video_url.url.trim())) {
      return {
        ...part,
        video_url: {
          ...part.video_url,
          url: normalizeDataUrl(part.video_url.url, 'video', images),
        },
      };
    }
    // The existing resolver distinguishes remote URLs and disabled local paths from raw base64.
    const source = resolveOpenAIVideoUrl(part.video_url);
    if (source?.type === 'base64') {
      const normalized = normalizeInlineSource(source, 'video', images);
      return {
        ...part,
        video_url: { ...part.video_url, url: normalized.data, mime_type: normalized.media_type },
      };
    }
  }
  return part;
}

// A whole user block can be a pasted image. Never rewrite surrounding prose or signed history.
function standaloneImage(text: string): InlineSource | undefined {
  const input = text.trim();
  const comma = input.indexOf(',');
  if (comma < 0 || !/^data:/iu.test(input)) {
    return undefined;
  }
  const header = input.slice('data:'.length, comma);
  if (!/;base64$/iu.test(header)) {
    return undefined;
  }
  const mime = header.slice(0, -';base64'.length);
  if (!/^image\/[a-z0-9.+-]+$/iu.test(mime)) {
    return undefined;
  }
  const data = input.slice(comma + 1);
  if (/^[a-z0-9+/]+={0,2}$/iu.test(data)) {
    return { media_type: mime, data };
  }
}

function normalizeOpenAIMessage(
  message: OpenAIChatRequest['messages'][number],
  images: ImageBudget,
) {
  const restoresMarkdown = !['system', 'developer', 'tool'].includes(message.role);
  let content = message.content;
  if (message.role === 'user') {
    if (typeof content === 'string' && standaloneImage(content)) {
      content = [{ type: 'image_url', image_url: { url: content.trim() } }];
    } else if (Array.isArray(content)) {
      content = content.map((part) =>
        part.type === 'text' && part.text && standaloneImage(part.text)
          ? { type: 'image_url' as const, image_url: { url: part.text.trim() } }
          : part,
      );
    }
  }
  if (Array.isArray(content)) {
    content = content.flatMap((part) =>
      message.role === 'tool' && part.type === 'text' && part.text
        ? openAIToolText(part.text, images, part)
        : [normalizeOpenAIPart(part, images, restoresMarkdown)],
    );
  } else if (typeof content === 'string' && message.role === 'tool') {
    const parts = openAIToolText(content, images);
    if (parts.length > 1) {
      content = parts;
    }
  } else if (typeof content === 'string' && restoresMarkdown) {
    content = normalizeMarkdownImages(content, images);
  }
  return { ...message, content };
}

export function admitOpenAIInlineMedia(request: OpenAIChatRequest): OpenAIChatRequest {
  const images = { count: 0, bytes: 0 };
  return {
    ...request,
    messages: request.messages.map((message) => normalizeOpenAIMessage(message, images)),
  };
}

function standaloneAnthropicImage(text: string): AnthropicContent | undefined {
  const source = standaloneImage(text);
  if (source) {
    return { type: 'image', source: { type: 'base64', ...source } };
  }
}

function normalizeAnthropicContent(
  content: string | AnthropicContent[],
  images: ImageBudget,
  restoresMarkdown: boolean,
  user: boolean,
): string | AnthropicContent[] {
  if (user) {
    if (typeof content === 'string') {
      const image = standaloneAnthropicImage(content);
      if (image) {
        content = [image];
      }
    } else {
      content = content.map((part) =>
        part.type === 'text' ? (standaloneAnthropicImage(part.text) ?? part) : part,
      );
    }
  }
  if (typeof content === 'string') {
    return restoresMarkdown ? normalizeMarkdownImages(content, images) : content;
  }
  return content.map((block) => normalizeAnthropicBlock(block, images, restoresMarkdown));
}

function anthropicToolText(text: string, images: ImageBudget): AnthropicContent[] {
  const extracted = admitToolResultText(text, images);
  return [
    { type: 'text', text: extracted.text },
    ...extracted.media.map(
      ({ inlineData }): AnthropicContent => ({
        type: 'image',
        source: { type: 'base64', media_type: inlineData.mimeType, data: inlineData.data },
      }),
    ),
  ];
}

function normalizeAnthropicBlock(
  block: AnthropicContent,
  images: ImageBudget,
  restoresMarkdown: boolean,
): AnthropicContent {
  if (block.type === 'text' && restoresMarkdown) {
    return { ...block, text: normalizeMarkdownImages(block.text, images) };
  }
  if (block.type === 'tool_result') {
    if (typeof block.content === 'string') {
      const parts = anthropicToolText(block.content, images);
      return { ...block, content: parts.length > 1 ? parts : block.content };
    }
    return {
      ...block,
      content: block.content.flatMap((part) =>
        part.type === 'text'
          ? anthropicToolText(part.text, images)
          : [normalizeAnthropicBlock(part, images, false)],
      ),
    };
  }
  if (
    (block.type === 'image' ||
      block.type === 'document' ||
      block.type === 'audio' ||
      block.type === 'video') &&
    block.source.type === 'base64'
  ) {
    return {
      ...block,
      source: {
        type: 'base64',
        ...normalizeInlineSource(
          block.source,
          block.type,
          images,
          block.type === 'image' && images.countPngBySize,
        ),
      },
    };
  }
  return block;
}

function normalizeMarkdownImages(text: string, images: ImageBudget): string {
  // Share the mapper's grammar so prose that is not converted to media stays prose.
  return text.replace(MARKDOWN_BASE64_IMAGE_PATTERN, (match, mime: string, data: string) => {
    const normalized = normalizeInlineSource({ media_type: mime, data }, 'image', images);
    return match.replace(
      `data:${mime};base64,${data}`,
      `data:${normalized.media_type};base64,${data}`,
    );
  });
}

export function admitAnthropicInlineMedia(
  request: AnthropicChatRequest,
  purpose: 'generation' | 'count' = 'generation',
): AnthropicChatRequest {
  const images: ImageBudget = {
    count: 0,
    bytes: 0,
    countPngBySize: purpose === 'count' ? true : undefined,
  };
  return {
    ...request,
    messages: request.messages.map((message) => ({
      ...message,
      content: normalizeAnthropicContent(
        message.content,
        images,
        message.role !== 'system' && !hasExplicitAssistantSignature(message.role, message.content),
        message.role === 'user',
      ),
    })),
  };
}

/** Native Gemini image slots share the same admission budget; tool arguments stay opaque. */
const FunctionAttachments = z.array(
  z
    .looseObject({
      inlineData: z.looseObject({ mimeType: z.string(), data: z.string() }).optional(),
      fileData: z.looseObject({ mimeType: z.string(), fileUri: z.string() }).optional(),
    })
    .refine((value) => !!value.inlineData !== !!value.fileData),
);

function normalizeGeminiMedia<T extends Pick<GeminiPart, 'inlineData'>>(
  part: T,
  images: ImageBudget,
) {
  const inline = part.inlineData;
  const mime = normalizeMimeType(inline?.mimeType);
  if (!inline || (!mime?.startsWith('image/') && mime !== 'application/pdf')) {
    return part;
  }
  const source = normalizeInlineSource(
    { media_type: inline.mimeType, data: inline.data },
    mime === 'application/pdf' ? 'document' : 'image',
    images,
  );
  return { ...part, inlineData: { ...inline, mimeType: source.media_type, data: source.data } };
}

function normalizeGeminiPart(part: GeminiPart, images: ImageBudget, user: boolean): GeminiPart {
  if (user && part.text && Object.keys(part).length === 1) {
    const image = standaloneImage(part.text);
    if (image) {
      const source = normalizeInlineSource(image, 'image', images);
      return { inlineData: { mimeType: source.media_type, data: source.data } };
    }
  }
  const normalized = normalizeGeminiMedia(part, images);
  const result = part.functionResponse;
  if (result?.parts === undefined) {
    return normalized;
  }
  const parsed = FunctionAttachments.safeParse(result.parts);
  if (!parsed.success) {
    throw new BadRequestException('Invalid function response attachment');
  }
  return {
    ...normalized,
    functionResponse: {
      ...result,
      parts: parsed.data.map((attachment) => normalizeGeminiMedia(attachment, images)),
    },
  };
}

export function admitGeminiInlineMedia(request: GeminiRequest): GeminiRequest {
  const images = { count: 0, bytes: 0 };

  return {
    ...request,
    contents: request.contents.map((content) => ({
      ...content,
      parts: content.parts.map((part) =>
        normalizeGeminiPart(part, images, content.role === 'user'),
      ),
    })),
    ...(request.systemInstruction
      ? {
          systemInstruction: {
            ...request.systemInstruction,
            parts: request.systemInstruction.parts.map((part) =>
              normalizeGeminiPart(part, images, false),
            ),
          },
        }
      : {}),
  };
}
