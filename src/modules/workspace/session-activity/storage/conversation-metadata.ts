import { ProtobufUtils } from '@/shared/serialization/protobuf';

type WireValue = bigint | Uint8Array;

export interface ContextCategory {
  key: string;
  kind: 'system-prompt' | 'tools' | 'skills' | 'chat-messages' | 'messages' | 'client';
  label: string;
  tokens: number;
  children: { kind: string; tokens: number }[];
}

export interface GenerationRecord {
  index: number;
  executionId: string;
  error: string;
  stepIndices: number[];
  modelName: string;
  modelEnum: number | null;
  executionModelEnum: number | null;
  role: 'execution' | 'planner' | '';
  providerInputTokens: number | null;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  reportedThinkingTokens: number | null;
  responseTokens: number;
  requestId: string;
  retries: number;
  retryErrors: string[];
  ttftMs: number | null;
  streamingMs: number | null;
  context: {
    usedTokens: number;
    maxTokens: number;
    categories: ContextCategory[];
  } | null;
}

export interface StepTiming {
  createdMs: number | null;
  viewableMs: number | null;
  finishedMs: number | null;
  completedMs: number | null;
  startedMs: number | null;
}

const emptyBytes = new Uint8Array();
const utf8 = new TextDecoder('utf-8', { ignoreBOM: true });

function readVarint(input: Uint8Array, start: number) {
  const limit = Math.min(input.length, start + 10);
  const result = ProtobufUtils.readVarint(input.subarray(0, limit), start);
  if (result.value > 0xffff_ffff_ffff_ffffn) {
    throw new RangeError('Invalid protobuf integer');
  }
  return result;
}

class ConversationWireMessage {
  private readonly fields = new Map<number, WireValue[]>();

  constructor(input: Uint8Array = emptyBytes) {
    let cursor = 0;
    while (cursor < input.length) {
      const tag = readVarint(input, cursor);
      const field = Number(tag.value >> 3n);
      const wire = Number(tag.value & 7n);
      if (field < 1 || field > 0x1fff_ffff) {
        throw new RangeError('Invalid protobuf field number');
      }
      cursor = tag.nextOffset;
      let value: WireValue;
      if (wire === 0) {
        const integer = readVarint(input, cursor);
        value = integer.value;
        cursor = integer.nextOffset;
      } else if (wire === 2) {
        const length = readVarint(input, cursor);
        const end = length.nextOffset + Number(length.value);
        if (end > input.length) {
          throw new RangeError('Truncated protobuf message');
        }
        value = input.subarray(length.nextOffset, end);
        cursor = end;
      } else {
        cursor = ProtobufUtils.skipField(input, cursor, wire);
        if (cursor > input.length) {
          throw new RangeError('Truncated protobuf field');
        }
        continue;
      }
      const values = this.fields.get(field);
      if (values) {
        values.push(value);
      } else {
        this.fields.set(field, [value]);
      }
    }
  }

  values(field: number): readonly WireValue[] {
    return this.fields.get(field) ?? [];
  }

  integer(field: number): number | null {
    const value = this.values(field)[0];
    return typeof value === 'bigint' ? Number(BigInt.asIntN(64, value)) : null;
  }

  bytes(field: number): Uint8Array | undefined {
    const value = this.values(field)[0];
    return value instanceof Uint8Array ? value : undefined;
  }

  text(field: number): string {
    return utf8.decode(this.bytes(field) ?? emptyBytes);
  }

  message(field: number): ConversationWireMessage {
    return new ConversationWireMessage(this.bytes(field));
  }

  messages(field: number): ConversationWireMessage[] {
    return this.values(field).flatMap((value) =>
      value instanceof Uint8Array ? [new ConversationWireMessage(value)] : [],
    );
  }

  milliseconds(field: number): number | null {
    const encoded = this.bytes(field);
    if (!encoded) {
      return null;
    }
    const time = new ConversationWireMessage(encoded);
    return (time.integer(1) ?? 0) * 1000 + (time.integer(2) ?? 0) / 1e6;
  }
}

function readStepIndices(encoded: readonly WireValue[]): number[] {
  const indices: number[] = [];
  for (const entry of encoded) {
    if (typeof entry === 'bigint') {
      indices.push(Number(BigInt.asIntN(64, entry)));
    } else {
      let offset = 0;
      while (offset < entry.length) {
        const packed = readVarint(entry, offset);
        indices.push(Number(BigInt.asIntN(32, packed.value)));
        offset = packed.nextOffset;
      }
    }
  }
  return indices;
}

function contextGroupKind(code: number | null, label: string): ContextCategory['kind'] {
  switch (code) {
    case 1:
      return 'system-prompt';
    case 2:
      return 'tools';
    case 5:
      return 'skills';
    case 7:
      return 'chat-messages';
    case 0:
    case null:
      break;
    default:
      return 'client';
  }
  if (label === 'System Prompt') {
    return 'system-prompt';
  }
  if (label === 'Chat Messages') {
    return 'chat-messages';
  }
  const lower = label.toLowerCase();
  const prefix = 'chat';
  const suffix = 'messages';
  if (
    lower === suffix ||
    (lower.length > prefix.length + suffix.length &&
      lower.startsWith(prefix) &&
      lower.endsWith(suffix) &&
      !lower.slice(prefix.length, -suffix.length).trim())
  ) {
    return 'messages';
  }
  return 'client';
}

function contextChildKind(label: string): string {
  const colon = label.indexOf(':');
  if (
    colon > 0 &&
    Array.from(label.slice(0, colon)).every((digit) => digit >= '0' && digit <= '9')
  ) {
    label = label.slice(colon + 1).trimStart();
  }
  const prefix = 'CORTEX_STEP_TYPE_';
  if (label.startsWith(prefix)) {
    label = label.slice(prefix.length);
  }
  let end = 0;
  while (end < label.length && label[end].trim()) {
    end += 1;
  }
  return label.slice(0, end);
}

function readContext(chat: ConversationWireMessage): GenerationRecord['context'] {
  const context = chat.message(9).message(10);
  const maxTokens = context.integer(4);
  if (maxTokens === null || maxTokens <= 0) {
    return null;
  }
  return {
    usedTokens: context.integer(1) ?? 0,
    maxTokens,
    categories: context
      .message(3)
      .messages(1)
      .map((group, position) => {
        const label = group.text(1);
        const kind = contextGroupKind(group.integer(2), label);
        return {
          key: `group-${position}`,
          kind,
          label,
          tokens: group.integer(4) ?? 0,
          children: group.messages(5).map((leaf) => {
            const label = leaf.text(1);
            return {
              kind: kind === 'system-prompt' ? label : contextChildKind(label),
              tokens: leaf.integer(3) ?? 0,
            };
          }),
        };
      }),
  };
}

export function decodeGenerationRecord(index: number, bytes: Uint8Array): GenerationRecord {
  const entry = new ConversationWireMessage(bytes);
  const model = entry.message(1);
  const usage = model.message(4);
  const modelEnum = model.integer(3) || null;
  const executionModelEnum = entry.message(3).message(60).integer(1) || null;
  const input = usage.integer(2);
  const cache = usage.integer(5);
  const thinking = usage.integer(9);
  const requestHeader = model.messages(20).find((item) => item.text(1) === 'request_id');

  return {
    index,
    executionId: entry.text(4),
    error: entry.text(5),
    stepIndices: readStepIndices(entry.values(2)),
    modelName: model.text(21) || model.text(19),
    modelEnum,
    executionModelEnum,
    role: executionModelEnum ? (modelEnum === executionModelEnum ? 'execution' : 'planner') : '',
    providerInputTokens: input === null && cache === null ? null : (input ?? 0) + (cache ?? 0),
    inputTokens: input ?? 0,
    cacheReadTokens: cache ?? 0,
    outputTokens: usage.integer(3) ?? 0,
    thinkingTokens: thinking ?? 0,
    reportedThinkingTokens: thinking,
    responseTokens: usage.integer(10) ?? 0,
    requestId: requestHeader?.text(2) ?? '',
    retries: model.integer(14) ?? 0,
    retryErrors: model
      .messages(17)
      .map((item) => item.text(3))
      .filter(Boolean),
    ttftMs: model.milliseconds(11),
    streamingMs: model.milliseconds(12),
    context: readContext(model),
  };
}

export function decodeStepTiming(bytes: Uint8Array): StepTiming {
  const step = new ConversationWireMessage(bytes);
  return {
    createdMs: step.milliseconds(1),
    viewableMs: step.milliseconds(6),
    finishedMs: step.milliseconds(7),
    completedMs: step.milliseconds(8),
    startedMs: step.milliseconds(32),
  };
}

function estimateTextTokens(text: string): number {
  let eastAsianUnits = 0;
  for (const character of text) {
    const unit = character.charCodeAt(0);
    if (
      (unit >= 0x3000 && unit <= 0x303f) ||
      (unit >= 0x3400 && unit <= 0x4dbf) ||
      (unit >= 0x4e00 && unit <= 0x9fff) ||
      (unit >= 0xff00 && unit <= 0xffef)
    ) {
      eastAsianUnits += 1;
    }
  }
  return Math.ceil(eastAsianUnits * 1.15 + (text.length - eastAsianUnits) / 3.8);
}

export function estimateCheckpointTokens(bytes: Uint8Array): number {
  const checkpoint = new ConversationWireMessage(bytes).message(30);
  const summary = estimateTextTokens(checkpoint.text(5));
  const requests = checkpoint
    .messages(30)
    .reduce((total, entry) => total + estimateTextTokens(entry.text(1)), 0);
  const estimate = summary + requests + Math.min(checkpoint.values(14).length, 200) * 35;
  return estimate > 0 ? Math.max(500, estimate) : 0;
}
