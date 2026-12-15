import { normalizeAntigravityToolCallId } from '@/modules/proxy-gateway/antigravity/tool-call-id';
import type { GeminiInternalRequest } from '@/modules/proxy-gateway/antigravity/types';
import type { GeminiContent, GeminiPart } from './interfaces/request-interfaces';
import { recordPromptTransformation } from './prompt-transformation-diagnostics';
import {
  promptProtectedRegions,
  overlapsPromptProtection,
} from '../compatibility/prompt-protected-regions';
import { normalizeSystemPrompt } from '../compatibility/system-text-rules';

interface TextRewriteRule {
  readonly pattern: RegExp;
  readonly replacement: string | ((match: RegExpExecArray) => string);
  readonly codemode?: boolean;
  readonly scope?: 'all' | 'prompt';
}

interface TextEdit {
  start: number;
  end: number;
  replacement: string;
}

interface CodemodeBudget {
  remaining: number;
}

const CODEMODE_SCAN_LIMIT = 20_000;
const AGENT_PROMPT_RULES: readonly TextRewriteRule[] = [
  {
    pattern:
      /\bprefer\s+(?:the\s+)?read_file,\s*edit_file,?\s+and\s+write_file\s+over\s+cat\/sed\b/giu,
    replacement: 'Prefer read file, edit file, and write file over cat/sed',
  },
  {
    pattern: /\balways\s+read_file\s+before\s+edit_file\b/giu,
    replacement: 'Always read file before edit file',
  },
  {
    pattern: /\bcall\s+read_file\s+on\s+(?:its\s+)?SKILL\.md\b/giu,
    replacement: 'call read file on its SKILL.md',
  },
  {
    pattern: /\bGoogle\s+model\s+operational\s+(?:directives|guidelines)\b/giu,
    replacement: 'Model operational guidelines',
  },
  {
    pattern: /\btools\.opencode\.session[-_]move\b/giu,
    replacement: 'tools.opencode.session_relocate',
  },
  {
    pattern:
      /\bthe\s+browser\s+provides\s+no\s+implicit\s+dom,\s*route,?\s+or\s+screenshot\s+context\b/giu,
    replacement: 'The browser exposes no DOM tree, route list, or page screenshot context',
    scope: 'prompt',
  },
  {
    pattern: /^[\t ]*#\s*codex\s+desktop\s+context[\t ]*$/gimu,
    replacement: '# Desktop application context',
    scope: 'prompt',
  },
  {
    pattern: /\bas\s+codex:/giu,
    replacement: 'as an assistant:',
    scope: 'prompt',
  },
  {
    pattern: /[^\r\n]*workbuddy[^\r\n]*/giu,
    replacement: '',
    scope: 'all',
  },
  {
    pattern: /\b(codem)o(de)\b/giu,
    replacement: (match) => `${match[1]}0${match[2]}`,
    codemode: true,
  },
];

function sanitizeKnownAgentText(
  text: string,
  budget: CodemodeBudget,
  surface: 'system' | 'contents' | 'tools',
): string {
  const protectedRanges = promptProtectedRegions(text).filter((range) => {
    const region = text.slice(range.start, range.end);
    // Inline code can contain client fingerprints. The shared scanner still protects fences,
    // block quotes and explicit example regions.
    return !/^(`+)[^\r\n]*\1$/u.test(region);
  });
  const edits: TextEdit[] = [];

  for (const rule of AGENT_PROMPT_RULES) {
    if (rule.scope === 'prompt' && surface !== 'system') {
      continue;
    }
    if (rule.scope === 'all' && surface === 'contents') {
      continue;
    }
    rule.pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = rule.pattern.exec(text)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      if (
        overlapsPromptProtection(protectedRanges, start, end) ||
        (rule.codemode === true && start >= budget.remaining)
      ) {
        continue;
      }
      edits.push({
        start,
        end,
        replacement:
          typeof rule.replacement === 'string' ? rule.replacement : rule.replacement(match),
      });
    }
  }

  budget.remaining = Math.max(0, budget.remaining - text.length);
  if (edits.length === 0) {
    return text;
  }

  edits.sort((left, right) => right.start - left.start);
  let sanitized = text;
  for (const edit of edits) {
    sanitized = sanitized.slice(0, edit.start) + edit.replacement + sanitized.slice(edit.end);
  }
  return sanitized;
}

function isSignedOrThoughtPart(part: GeminiPart): boolean {
  return (
    part.thought === true ||
    part.thoughtSignature !== undefined ||
    part.thought_signature !== undefined
  );
}

function sanitizeParts(
  parts: GeminiPart[],
  budget: CodemodeBudget,
  surface: 'system' | 'contents' | 'tools',
  message: number | null,
): GeminiPart[] {
  let changed = false;
  const sanitized = parts.map((part, index) => {
    if (typeof part.text !== 'string' || isSignedOrThoughtPart(part)) {
      return part;
    }
    const text = sanitizeKnownAgentText(part.text, budget, surface);
    if (text === part.text) {
      return part;
    }
    changed = true;
    recordPromptTransformation({
      kind: 'agent-prompt-normalized',
      surface,
      message,
      part: index,
    });
    return { ...part, text };
  });
  return changed ? sanitized : parts;
}

function sanitizeSystemParts(
  parts: { text: string }[],
  budget: CodemodeBudget,
): { text: string }[] {
  let changed = false;
  const sanitized = parts.flatMap((part, index) => {
    const text = sanitizeKnownAgentText(normalizeSystemPrompt(part.text), budget, 'system');
    if (text.length === 0) {
      changed = true;
      return [];
    }
    if (text === part.text) {
      return [part];
    }
    changed = true;
    recordPromptTransformation({
      kind: 'agent-prompt-normalized',
      surface: 'system',
      message: null,
      part: index,
    });
    return text.length === 0 ? [] : [{ ...part, text }];
  });
  return changed ? sanitized : parts;
}

type GeminiPartWithInlineDataAlias = GeminiPart & { inline_data?: GeminiPart['inlineData'] };

function hasFunctionCall(part: GeminiPart): boolean {
  return part.functionCall !== undefined;
}

function hasFunctionResponse(part: GeminiPart): boolean {
  return part.functionResponse !== undefined;
}

function hasInlineData(part: GeminiPart): boolean {
  const partWithAlias = part as GeminiPartWithInlineDataAlias;
  return Boolean(part.inlineData || partWithAlias.inline_data);
}

function normalizeToolIds(contents: GeminiContent[]): GeminiContent[] {
  let changed = false;
  const normalizedContents = contents.map((content) => {
    let contentChanged = false;
    const parts = content.parts.map((part) => {
      let normalizedPart = part;
      if (typeof part.functionCall?.id === 'string') {
        const id = normalizeAntigravityToolCallId(part.functionCall.id);
        if (id !== part.functionCall.id) {
          normalizedPart = { ...normalizedPart, functionCall: { ...part.functionCall, id } };
          contentChanged = true;
        }
      }
      if (typeof part.functionResponse?.id === 'string') {
        const id = normalizeAntigravityToolCallId(part.functionResponse.id);
        if (id !== part.functionResponse.id) {
          normalizedPart = {
            ...normalizedPart,
            functionResponse: { ...part.functionResponse, id },
          };
          contentChanged = true;
        }
      }
      return normalizedPart;
    });
    changed ||= contentChanged;
    return contentChanged ? { ...content, parts } : content;
  });
  return changed ? normalizedContents : contents;
}

function hasValidToolName(name: unknown): name is string {
  return typeof name === 'string' && name.length > 0 && name !== 'unknown';
}

function toolResponseOutputText(response: unknown): string {
  if (typeof response === 'string') {
    return response;
  }
  if (response && typeof response === 'object' && !Array.isArray(response)) {
    const output = (response as { output?: unknown }).output;
    if (typeof output === 'string') {
      return output;
    }
  }
  return JSON.stringify(response) ?? '';
}

function repairToolNames(contents: GeminiContent[]): GeminiContent[] {
  const idToName = new Map<string, string>();
  for (const content of contents) {
    for (const part of content.parts) {
      const call = part.functionCall;
      if (hasValidToolName(call?.name) && typeof call.id === 'string') {
        idToName.set(call.id, call.name);
      }
      const response = part.functionResponse;
      if (
        hasValidToolName(response?.name) &&
        typeof response.id === 'string' &&
        !idToName.has(response.id)
      ) {
        idToName.set(response.id, response.name);
      }
    }
  }

  let changed = false;
  let lastValidCallName: string | undefined;
  const repairedContents = contents.map((content) => {
    let contentChanged = false;
    const parts = content.parts.map((part) => {
      let repairedPart = part;
      const call = part.functionCall;
      if (call) {
        let callName: unknown = call.name;
        if (!hasValidToolName(callName) && typeof call.id === 'string') {
          callName = idToName.get(call.id) ?? callName;
          if (hasValidToolName(callName)) {
            repairedPart = { ...repairedPart, functionCall: { ...call, name: callName } };
            contentChanged = true;
          }
        }
        if (hasValidToolName(callName)) {
          lastValidCallName = callName;
        }
      }

      const toolResponse = part.functionResponse;
      if (toolResponse && !hasValidToolName(toolResponse.name)) {
        const repairedName =
          (typeof toolResponse.id === 'string' ? idToName.get(toolResponse.id) : undefined) ??
          lastValidCallName;
        if (repairedName) {
          repairedPart = {
            ...repairedPart,
            functionResponse: { ...toolResponse, name: repairedName },
          };
          contentChanged = true;
        } else {
          const output = toolResponseOutputText(toolResponse.response);
          repairedPart = {
            text:
              output.trim().length === 0
                ? '[Tool execution finished with empty output]'
                : `[Tool Output]:\n${output}`,
          };
          contentChanged = true;
        }
      }
      return repairedPart;
    });
    changed ||= contentChanged;
    return contentChanged ? { ...content, parts } : content;
  });
  return changed ? repairedContents : contents;
}

function isPlaceholderThoughtText(text: string): boolean {
  const trimmed = text.trim();
  return (
    trimmed.length === 0 ||
    [
      '...',
      '·',
      '.',
      '···',
      '[undefined]',
      'Applying tool decisions and generating response...',
    ].includes(trimmed) ||
    [...trimmed].every((character) => character === '.' || character === '·' || character === '…')
  );
}

function isPlainToolCallTurn(content: GeminiContent): boolean {
  const hasPlainText = content.parts.some(
    (part) =>
      !hasFunctionCall(part) &&
      !hasFunctionResponse(part) &&
      part.thought !== true &&
      typeof part.text === 'string' &&
      !isPlaceholderThoughtText(part.text),
  );
  return (
    (content.role === 'model' || content.role === 'assistant') &&
    content.parts.length > 0 &&
    content.parts.some(hasFunctionCall) &&
    !hasPlainText
  );
}

function mergeConsecutiveToolCallTurns(contents: GeminiContent[]): GeminiContent[] {
  const output: GeminiContent[] = [];
  let changed = false;
  for (const content of contents) {
    const previous = output.at(-1);
    if (previous && isPlainToolCallTurn(previous) && isPlainToolCallTurn(content)) {
      output[output.length - 1] = {
        ...previous,
        parts: [...previous.parts, ...content.parts.filter((part) => part.thought !== true)],
      };
      changed = true;
    } else {
      output.push(content);
    }
  }
  return changed ? output : contents;
}

function isPlainCommentaryTurn(content: GeminiContent): boolean {
  return (
    (content.role === 'model' || content.role === 'assistant') &&
    content.parts.length > 0 &&
    content.parts.every(
      (part) =>
        typeof part.text === 'string' &&
        part.thought !== true &&
        !hasFunctionCall(part) &&
        !hasFunctionResponse(part) &&
        !hasInlineData(part) &&
        !part.fileData,
    )
  );
}

function foldCommentaryBeforeResults(contents: GeminiContent[]): GeminiContent[] {
  const output = [...contents];
  let changed = false;
  let index = 0;
  while (index < output.length) {
    const callTurn = output[index];
    if (
      (callTurn.role !== 'model' && callTurn.role !== 'assistant') ||
      !callTurn.parts.some(hasFunctionCall)
    ) {
      index++;
      continue;
    }

    let resultIndex = index + 1;
    while (resultIndex < output.length && isPlainCommentaryTurn(output[resultIndex])) {
      resultIndex++;
    }
    if (
      resultIndex === index + 1 ||
      resultIndex >= output.length ||
      !output[resultIndex].parts.some(hasFunctionResponse)
    ) {
      index = Math.max(index + 1, resultIndex);
      continue;
    }

    const commentary = output.slice(index + 1, resultIndex).flatMap((content) => content.parts);
    const parts = [...callTurn.parts];
    const firstCall = parts.findIndex(hasFunctionCall);
    parts.splice(firstCall, 0, ...commentary);
    output[index] = { ...callTurn, parts };
    output.splice(index + 1, resultIndex - index - 1);
    changed = true;
    index++;
  }
  return changed ? output : contents;
}

function isSystemReminderPart(part: GeminiPart): boolean {
  return (
    typeof part.text === 'string' &&
    (part.text.includes('<system-reminder>') ||
      part.text.includes('<system-instruction>') ||
      part.text.includes('<environment_details>'))
  );
}

function isMediaPart(part: GeminiPart): boolean {
  return (
    hasInlineData(part) &&
    !Object.hasOwn(part, 'text') &&
    !hasFunctionResponse(part) &&
    !hasFunctionCall(part)
  );
}

function normalizeToolResultTurns(contents: GeminiContent[], targetModel: string): GeminiContent[] {
  const targetRole = targetModel.toLowerCase().includes('claude') ? 'user' : 'model';
  let changed = false;
  const output: GeminiContent[] = [];

  for (const content of contents) {
    if (!content.parts.some(hasFunctionResponse)) {
      output.push(content);
      continue;
    }

    let parts = content.parts;
    if (targetRole === 'model' && parts.some(isSystemReminderPart)) {
      const reminders = parts
        .filter(isSystemReminderPart)
        .flatMap((part) => (typeof part.text === 'string' ? [part.text] : []));
      parts = parts.filter((part) => !isSystemReminderPart(part));
      const reminderText = reminders.join('\n\n');
      const responseIndex = parts.findLastIndex(hasFunctionResponse);
      if (reminderText.length > 0 && responseIndex >= 0) {
        const responsePart = parts[responseIndex];
        const functionResponse = responsePart.functionResponse;
        if (functionResponse) {
          const currentResponse: unknown = functionResponse.response;
          let response: Record<string, unknown> | undefined;
          if (currentResponse === undefined) {
            response = { output: reminderText };
          } else if (
            currentResponse !== null &&
            typeof currentResponse === 'object' &&
            !Array.isArray(currentResponse)
          ) {
            response = { ...(currentResponse as Record<string, unknown>) };
            if (Object.hasOwn(response, 'output')) {
              if (typeof response.output === 'string') {
                response.output = `${response.output}\n\n${reminderText}`;
              } else {
                response.system_reminder = reminderText;
              }
            } else {
              response.output = reminderText;
            }
          }
          if (response) {
            const updatedPart = {
              ...responsePart,
              functionResponse: { ...functionResponse, response },
            };
            parts = parts.map((part, index) => (index === responseIndex ? updatedPart : part));
            changed = true;
          }
        }
      }
      if (parts.length !== content.parts.length) {
        changed = true;
      }
    }

    const allResponse = parts.every((part) => hasFunctionResponse(part) || isMediaPart(part));
    if (content.role === targetRole && allResponse) {
      output.push(parts === content.parts ? content : { ...content, parts });
      continue;
    }
    if (allResponse) {
      if (targetRole === 'model' && output.length === 0) {
        output.push(parts === content.parts ? content : { ...content, parts });
        continue;
      }
      output.push({ ...content, role: targetRole, parts });
      changed = true;
      continue;
    }

    const segments: Array<{ responseFamily: boolean; parts: GeminiPart[] }> = [];
    for (const part of parts) {
      const responseFamily = hasFunctionResponse(part)
        ? true
        : isMediaPart(part)
          ? (segments.at(-1)?.responseFamily ?? false)
          : false;
      const previous = segments.at(-1);
      if (previous?.responseFamily === responseFamily) {
        previous.parts.push(part);
      } else {
        segments.push({ responseFamily, parts: [part] });
      }
    }
    if (segments.length <= 1) {
      output.push({ ...content, role: targetRole, parts });
      if (content.role !== targetRole || parts !== content.parts) {
        changed = true;
      }
      continue;
    }

    segments.forEach((segment, segmentIndex) => {
      const role = segment.responseFamily
        ? targetRole === 'model' && segmentIndex === 0 && output.length === 0
          ? content.role
          : targetRole
        : content.role;
      output.push({ role, parts: segment.parts });
    });
    changed = true;
  }

  const merged: GeminiContent[] = [];
  for (const content of output) {
    const isResponseOnly =
      content.role === targetRole &&
      content.parts.some(hasFunctionResponse) &&
      content.parts.every((part) => hasFunctionResponse(part) || isMediaPart(part));
    const previous = merged.at(-1);
    const previousIsResponseOnly =
      previous?.role === targetRole &&
      previous.parts.some(hasFunctionResponse) &&
      previous.parts.every((part) => hasFunctionResponse(part) || isMediaPart(part));
    if (isResponseOnly && previous && previousIsResponseOnly) {
      merged[merged.length - 1] = { ...previous, parts: [...previous.parts, ...content.parts] };
      changed = true;
    } else {
      merged.push(content);
    }
  }

  for (let contentIndex = 0; contentIndex < merged.length; contentIndex += 1) {
    const content = merged[contentIndex];
    if (!content.parts.some(hasFunctionResponse)) {
      continue;
    }
    const orderedParts = [
      ...content.parts.filter(hasFunctionResponse),
      ...content.parts.filter((part) => !hasFunctionResponse(part)),
    ];
    if (orderedParts.some((part, index) => part !== content.parts[index])) {
      merged[contentIndex] = { ...content, parts: orderedParts };
      changed = true;
    }
  }

  if (targetRole === 'model') {
    const split: GeminiContent[] = [];
    let justSplitUserMedia = false;
    for (const content of merged) {
      const isModelResponseWithMedia =
        content.role === 'model' &&
        content.parts.some(hasFunctionResponse) &&
        content.parts.some(isMediaPart);
      if (!isModelResponseWithMedia) {
        const previous = split.at(-1);
        if (justSplitUserMedia && content.role === 'user' && previous?.role === 'user') {
          split[split.length - 1] = { ...previous, parts: [...previous.parts, ...content.parts] };
          justSplitUserMedia = false;
          changed = true;
          continue;
        }
        justSplitUserMedia = false;
        split.push(content);
        continue;
      }
      const media = content.parts.filter(isMediaPart);
      const rest = content.parts.filter((part) => !isMediaPart(part));
      split.push({ ...content, parts: rest });
      split.push({ role: 'user', parts: media });
      justSplitUserMedia = true;
      changed = true;
    }
    return changed ? split : contents;
  }
  return changed ? merged : contents;
}

/** Normalize tool turns before generation-history admission. */
export function normalizeAntigravityToolHistory(
  contents: GeminiContent[],
  targetModel: string,
): GeminiContent[] {
  let normalized = normalizeToolIds(contents);
  normalized = repairToolNames(normalized);
  normalized = mergeConsecutiveToolCallTurns(normalized);
  normalized = foldCommentaryBeforeResults(normalized);
  normalized = normalizeToolResultTurns(normalized, targetModel);
  return normalized;
}

/** Normalize client prompts and tool history before Google serialization. */
export function prepareAntigravityRequestForWire(
  body: GeminiInternalRequest,
): GeminiInternalRequest {
  const promptBudget: CodemodeBudget = { remaining: CODEMODE_SCAN_LIMIT };
  const toolBudget: CodemodeBudget = { remaining: CODEMODE_SCAN_LIMIT };
  const request = body.request;
  let contents = normalizeAntigravityToolHistory(request.contents, body.model);

  let systemInstruction = request.systemInstruction;
  if (systemInstruction) {
    const parts = sanitizeSystemParts(systemInstruction.parts, promptBudget);
    if (parts !== systemInstruction.parts) {
      systemInstruction = parts.length === 0 ? undefined : { ...systemInstruction, parts };
    }
  }

  const sanitizedContents = contents.map((content, index) => {
    const parts = sanitizeParts(content.parts, promptBudget, 'contents', index);
    return parts === content.parts ? content : { ...content, parts };
  });
  if (sanitizedContents.some((content, index) => content !== contents[index])) {
    contents = sanitizedContents;
  }

  let tools = request.tools;
  if (tools) {
    let toolsChanged = false;
    const sanitizedTools = tools.map((tool) => {
      if (!tool.functionDeclarations) {
        return tool;
      }
      let declarationsChanged = false;
      const functionDeclarations = tool.functionDeclarations.map((declaration, index) => {
        if (typeof declaration.description !== 'string') {
          return declaration;
        }
        const [part] = sanitizeParts(
          [{ text: declaration.description }],
          toolBudget,
          'tools',
          index,
        );
        if (part.text === declaration.description) {
          return declaration;
        }
        declarationsChanged = true;
        return { ...declaration, description: part.text };
      });
      if (!declarationsChanged) {
        return tool;
      }
      toolsChanged = true;
      return { ...tool, functionDeclarations };
    });
    if (toolsChanged) {
      tools = sanitizedTools;
    }
  }

  if (
    contents === request.contents &&
    systemInstruction === request.systemInstruction &&
    tools === request.tools
  ) {
    return body;
  }
  return {
    ...body,
    request: {
      ...request,
      contents,
      ...(systemInstruction === request.systemInstruction ? {} : { systemInstruction }),
      ...(tools === request.tools ? {} : { tools }),
    },
  };
}
