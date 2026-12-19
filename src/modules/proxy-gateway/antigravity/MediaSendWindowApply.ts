import type { ImageSchedulerConfig } from '@/modules/config/types';
import {
  MEDIA_WINDOW_OMISSION_TEXT,
  type MediaWindowCandidate,
  planMediaSendWindow,
} from '../../../server/gateway/common/media-send-window';
import type { GeminiContent, GeminiPart } from './types';

const BASE64_MEDIA_DATA_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/u;

function decodedInlineMediaBytes(data: string): number | null {
  const encoded = data.trim();
  if (
    encoded.length === 0 ||
    encoded.length % 4 !== 0 ||
    !BASE64_MEDIA_DATA_PATTERN.test(encoded) ||
    encoded.slice(0, -2).includes('=')
  ) {
    return null;
  }
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
  return (encoded.length / 4) * 3 - padding;
}

interface PartPosition {
  parts: GeminiPart[];
  partIndex: number;
}

interface GeminiMediaSlot extends MediaWindowCandidate {
  position: PartPosition;
  attachmentIndex?: number;
  pdf: boolean;
}

function mediaSize(part: Pick<GeminiPart, 'inlineData' | 'fileData'>) {
  const mime = (part.inlineData?.mimeType ?? part.fileData?.mimeType)?.toLowerCase();
  const pdf = mime === 'application/pdf';
  if (!pdf && !mime?.startsWith('image/')) {
    return;
  }
  const bytes = part.inlineData ? decodedInlineMediaBytes(part.inlineData.data) : 0;
  if (bytes !== null) {
    return { inline: !!part.inlineData, bytes, pdf };
  }
}

function collectGeminiMediaSlots(
  contents: GeminiContent[],
  protectedContentIndexes: ReadonlySet<number>,
): GeminiMediaSlot[] {
  const slots: GeminiMediaSlot[] = [];
  for (const [contentIndex, content] of contents.entries()) {
    const protectedItem = protectedContentIndexes.has(contentIndex);
    for (const [partIndex, part] of content.parts.entries()) {
      const size = mediaSize(part);
      const attachments = part.functionResponse?.parts;
      if (!size && attachments == null) {
        continue;
      }
      const position = { parts: content.parts, partIndex };
      if (size) {
        slots.push({ position, ...size, protected: protectedItem });
      }
      for (const [attachmentIndex, attachment] of (attachments ?? []).entries()) {
        const attached = mediaSize(attachment);
        if (attached) {
          slots.push({
            position,
            attachmentIndex,
            ...attached,
            protected: protectedItem,
          });
        }
      }
    }
  }
  return slots;
}

/**
 * Current-operation boundary: everything after the last model turn, including
 * the trailing user/tool-result media, is protected from the window.
 */
export function resolveProtectedGeminiContentIndexes(contents: GeminiContent[]): Set<number> {
  const lastModelIndex = contents.findLastIndex((content) => content.role === 'model');
  return new Set(contents.map((_, index) => index).filter((index) => index > lastModelIndex));
}

export function applyGeminiMediaSendWindow(
  contents: GeminiContent[],
  config: ImageSchedulerConfig | undefined,
  protectedContentIndexes: ReadonlySet<number> = resolveProtectedGeminiContentIndexes(contents),
): GeminiContent[] {
  if (config?.send_window_enabled !== true) {
    return contents;
  }
  const slots = collectGeminiMediaSlots(contents, protectedContentIndexes);
  const plan = planMediaSendWindow(slots, config);
  // Group omissions by result position so a long attachment list is filtered just once.
  const removed = new Map<PartPosition, Set<number>>();
  for (const index of plan.omitted) {
    const { position, attachmentIndex, pdf } = slots[index];
    if (attachmentIndex !== undefined) {
      const indexes = removed.get(position) ?? new Set<number>();
      indexes.add(attachmentIndex);
      removed.set(position, indexes);
      continue;
    }
    position.parts[position.partIndex] = {
      text: pdf
        ? '[PDF omitted from this request by the configured history media window]'
        : MEDIA_WINDOW_OMISSION_TEXT,
    };
  }
  for (const [{ parts, partIndex }, indexes] of removed) {
    const part = parts[partIndex];
    const response = part.functionResponse;
    if (response?.parts) {
      const { parts: attachments, ...result } = response;
      const kept = attachments.filter((_, i) => !indexes.has(i));
      parts[partIndex] = {
        ...part,
        functionResponse: kept.length ? { ...result, parts: kept } : result,
      };
    }
  }
  return contents;
}
