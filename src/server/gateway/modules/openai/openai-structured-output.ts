import type {
  OpenAIChoice,
  OpenAIResponseFormat,
} from '../../common/interfaces/request-interfaces';

export function isStructuredOpenAIResponseFormat(
  format: OpenAIResponseFormat | undefined,
): boolean {
  return format?.type === 'json_schema' || format?.type === 'json_object';
}

export function normalizeStructuredOpenAIChoice(choice: OpenAIChoice): OpenAIChoice {
  const { content, refusal, tool_calls } = choice.message;
  if (
    choice.finish_reason !== 'stop' ||
    refusal ||
    tool_calls?.length ||
    typeof content !== 'string'
  ) {
    return choice;
  }

  const payload = normalizeFencedJson(content);
  return payload === content
    ? choice
    : { ...choice, message: { ...choice.message, content: payload } };
}
function normalizeFencedJson(content: string): string {
  const fenced = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/iu.exec(content.trim());
  if (fenced?.[1] === undefined) {
    return content;
  }

  const payload = fenced[1].trim();
  try {
    JSON.parse(payload);
  } catch {
    return content;
  }
  return payload;
}

// Only hold a possible leading fence. Invalid, incomplete and oversized answers stay literal.
export class StructuredJsonStream {
  private pending = '';
  private literal = false;
  private checkingStart = true;
  private bytes = 0;

  push(text: string): string {
    if (this.literal || !text) {
      return text;
    }
    this.bytes += Buffer.byteLength(text);
    if (this.checkingStart) {
      const first = text.trimStart()[0];
      if (first !== undefined) {
        this.checkingStart = false;
        if (first !== '\x60') {
          return this.finish(false) + text;
        }
      }
    }
    if (this.bytes > 1024 * 1024) {
      return this.finish(false) + text;
    }
    this.pending += text;
    return '';
  }

  finish(success: boolean): string {
    this.literal = true;
    const content = this.pending;
    this.pending = '';
    return success ? normalizeFencedJson(content) : content;
  }
}
