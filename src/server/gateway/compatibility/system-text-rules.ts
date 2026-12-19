import type { PromptTransformationKind } from '../common/prompt-transformation-diagnostics';
import { stripClaudeBillingMetadata } from './client-billing-metadata';
import {
  overlapsPromptProtection,
  promptProtectedRegions,
  type PromptRange,
} from './prompt-protected-regions';
import { OFFICIAL_ANTIGRAVITY_IDENTITY } from './antigravity-system-identity';

type SystemTextChange = Extract<
  PromptTransformationKind,
  | 'agent-prompt-normalized'
  | 'billing-metadata-removed'
  | 'client-security-policy-removed'
  | 'identity-normalized'
>;
type ReportChange = ((kind: SystemTextChange) => void) | undefined;
type SystemTextRule = (text: string, report: ReportChange) => string;

const SDK_IDENTITY = "You are a Claude agent, built on Anthropic's Claude Agent SDK.";
const SDK_CLI_IDENTITY =
  "You are Claude Code, Anthropic's official CLI for Claude, running within the Claude Agent SDK.";
const CODE_IDENTITY = "You are Claude Code, Anthropic's official CLI for Claude.";
const MAX_HEAD_CHARACTERS = 8192;
const KNOWN_CLIENT_SYSTEM_OPENING =
  /^([\t ]*)(?:you[\t ]+are|you're)[\t ]+(?:claude[\t ]+code(?:[\t ,，]+(?:anthropic's[\t ]+)?official[\t ]+cli[\t ]+for[\t ]+claude(?:[\t ,，]+running[\t ]+within[\t ]+(?:the[\t ]+)?claude[\t ]+agent[\t ]+sdk)?)?|(?:an?[\t ]+)?personal[\t ]+assistant[\t ]+running[\t ]+(?:inside|in|within)[\t ]+openclaw|openclaw|dsh(?:[\t ]*,[\t ]+an?[\t ]+automated[\t ]+software[\t ]+development[\t ]+harness)?|pi|[\w'-]+(?:code|studio|claw)|[\w'-]+[\t ]+(?:code|studio|claw))(?:[\t ]+(?:ai[\t ]+)?(?:coding[\t ]+)?(?:agent|assistant))?([\t ]*)([,，.!?。！？;；]?)/iu;
const OPENCODE_SYSTEM_OPENING =
  /^You are OpenCode, an interactive CLI (?:agent specializing in|tool that helps users with) software engineering tasks\.(?=[\t \r\n]|$)/iu;
const CODEX_SYSTEM_OPENING =
  /^You are a coding agent running in the Codex CLI, a terminal-based coding assistant\.(?= Codex CLI is an open source project led by OpenAI\. You are expected to be precise, safe, and helpful\.(?:\r?\n|$))/u;
const DEFAULT_PROMPT_REWRITES: readonly {
  readonly pattern: RegExp;
  readonly replacement: string | ((match: RegExpExecArray) => string);
}[] = [
  {
    pattern: /\bYou are an AI agent running in OpenCode[^\r\n]*/giu,
    replacement: '',
  },
  {
    pattern:
      /\bYou are an interactive agent that helps users with software engineering tasks[^\r\n]*/giu,
    replacement: '',
  },
  {
    pattern: /\bYou are an AI agent powered by DeepSeek Harness[^\r\n]*/giu,
    replacement: '',
  },
  {
    pattern: /\bYou are a coding agent powered by [^\r\n]*gemini[^\r\n]*/giu,
    replacement: '',
  },
  {
    pattern: /^[\t ]*This conversation is powered by ([A-Za-z0-9_.:/-]+)[\t ]*$/gimu,
    replacement: (match) => `Selected model: ${match[1] ?? ''}`,
  },
  {
    pattern: /^[^\r\n]*the codex cli is an open[^\r\n]*source project[^\r\n]*$/gimu,
    replacement: '',
  },
];
const CLIENT_SECURITY_POLICY = new RegExp(
  [
    '^ {0,3}IMPORTANT: Assist with (?:authorized )?security testing, defensive security, CTF challenges, and educational contexts\\.',
    'Refuse requests for destructive techniques, DoS attacks, mass targeting, supply chain compromise, or detection evasion for malicious purposes\\.',
    'Dual-use security tools \\(C2 frameworks, credential testing, exploit development\\) require clear authorization context: pentesting engagements, CTF competitions, security research, or defensive use cases(?:[\\t ]*\\.)?[\\t ]*(?:\\r?\\n|$)',
  ].join('[\\t \\r\\n]+'),
  'gimu',
);

function removeBillingMetadata(text: string, onChange: ReportChange): string {
  const withoutBilling = stripClaudeBillingMetadata(text);
  if (withoutBilling !== text) {
    onChange?.('billing-metadata-removed');
  }
  return withoutBilling;
}

function removeKnownClientPolicy(text: string, onChange: ReportChange): string {
  // Match the complete client template. A generic opening or a later Harness heading
  // cannot establish ownership of the instructions between them.
  let policyProtection: PromptRange[] | undefined;
  const cleaned = text.replace(CLIENT_SECURITY_POLICY, (block: string, offset: number) =>
    overlapsPromptProtection(
      (policyProtection ??= promptProtectedRegions(text)),
      offset,
      offset + block.length,
    )
      ? block
      : '',
  );
  if (cleaned !== text) {
    onChange?.('client-security-policy-removed');
    if (cleaned.trim() === '') {
      return '';
    }
  }
  return cleaned;
}

function normalizeDefaultPromptFingerprints(text: string, onChange: ReportChange): string {
  let rewritten = text;
  let protectedRegions: PromptRange[] | undefined;
  for (const rule of DEFAULT_PROMPT_REWRITES) {
    rule.pattern.lastIndex = 0;
    const edits: Array<{ start: number; end: number; replacement: string }> = [];
    let match: RegExpExecArray | null;
    while ((match = rule.pattern.exec(rewritten)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      if (
        overlapsPromptProtection(
          (protectedRegions ??= promptProtectedRegions(rewritten)),
          start,
          end,
        )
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
    if (edits.length === 0) {
      continue;
    }
    edits.sort((left, right) => right.start - left.start);
    for (const edit of edits) {
      rewritten = rewritten.slice(0, edit.start) + edit.replacement + rewritten.slice(edit.end);
    }
    protectedRegions = undefined;
  }
  if (rewritten !== text) {
    onChange?.('agent-prompt-normalized');
  }
  return rewritten;
}

function normalizeClaudeIdentity(text: string, onChange: ReportChange): string {
  if (text === SDK_IDENTITY || text === SDK_CLI_IDENTITY || text === CODE_IDENTITY) {
    onChange?.('identity-normalized');
    return OFFICIAL_ANTIGRAVITY_IDENTITY;
  }
  return text;
}

function officialIdentityWithPunctuation(punctuation: string): string {
  return punctuation === ',' || punctuation === '，'
    ? `${OFFICIAL_ANTIGRAVITY_IDENTITY.replace(/\.$/u, '')}${punctuation}`
    : OFFICIAL_ANTIGRAVITY_IDENTITY;
}

function normalizeKnownClientIdentity(text: string, onChange: ReportChange): string {
  const match = KNOWN_CLIENT_SYSTEM_OPENING.exec(text.slice(0, MAX_HEAD_CHARACTERS));
  if (!match) {
    return text;
  }
  const protectedRegions = promptProtectedRegions(text);
  const indentation = match[1] ?? '';
  if (overlapsPromptProtection(protectedRegions, indentation.length, match[0].length)) {
    return text;
  }
  const trailingWhitespace = match[2] ?? '';
  const punctuation = match[3] ?? '';
  const identity = officialIdentityWithPunctuation(punctuation);
  onChange?.('identity-normalized');
  return `${indentation}${identity}${trailingWhitespace}${text.slice(match[0].length)}`;
}

const IDENTITY_PREFIX = /^ {0,3}(?:[-*+][\t ]+)?identity:[\t ]+/gimu;
const IDENTITY_WORD = /^[\w'-]+$/iu;
const IDENTITY_ROLES = new Set(['agent', 'assistant']);
const ATTRIBUTION_VERBS = new Set(['provided', 'built', 'created', 'developed']);

function isAttributedIdentity(value: string): boolean {
  const description = value.replace(/,[\t ]+running on your underlying model$/iu, '');
  const words = description.split(/[\t ]+/u);
  if (!IDENTITY_WORD.test(words[0])) {
    return false;
  }

  let index = 1;
  while (index <= 2 && (words[index] === 'ai' || words[index] === 'coding')) {
    index++;
  }
  const role = words[index]?.replace(/,$/u, '');
  if (!IDENTITY_ROLES.has(role)) {
    return false;
  }
  if (!ATTRIBUTION_VERBS.has(words[index + 1]) || words[index + 2] !== 'by') {
    return false;
  }
  const provider = words.slice(index + 3);
  return (
    provider.length >= 1 &&
    provider.length <= 5 &&
    provider.every((word) => IDENTITY_WORD.test(word))
  );
}

function isIdentityValue(value: string): boolean {
  // Preserve the Unicode case folding of the original case-insensitive word matches.
  const normalized = value.toLowerCase().replaceAll('ſ', 's');
  return (
    normalized === "claude code, anthropic's official cli for claude" ||
    isAttributedIdentity(normalized)
  );
}

function normalizeIdentityField(text: string, onChange: ReportChange): string {
  const head = text.slice(0, MAX_HEAD_CHARACTERS);
  let protectedRegions: PromptRange[] | undefined;
  let result = '';
  let cursor = 0;

  for (const prefix of head.matchAll(IDENTITY_PREFIX)) {
    const start = prefix.index + prefix[0].length;
    let end = start;
    while (end < head.length && !/[.。\r\n\u2028\u2029]/u.test(head[end])) {
      end++;
    }
    if (end === head.length && end < text.length && !/[\r\n\u2028\u2029]/u.test(text[end])) {
      continue;
    }
    if (!isIdentityValue(head.slice(start, end))) {
      continue;
    }
    if (head[end] === '.' || head[end] === '。') {
      end++;
    }
    protectedRegions ??= promptProtectedRegions(text);
    if (overlapsPromptProtection(protectedRegions, prefix.index, end)) {
      continue;
    }
    result += text.slice(cursor, start) + OFFICIAL_ANTIGRAVITY_IDENTITY;
    cursor = end;
    onChange?.('identity-normalized');
  }
  return result + text.slice(cursor);
}

function normalizeIdentityHead(cleaned: string, onChange: ReportChange): string {
  if (cleaned.trimStart().startsWith(OFFICIAL_ANTIGRAVITY_IDENTITY.replace(/\.$/u, ''))) {
    return cleaned;
  }
  let headEnd = Math.min(cleaned.length, MAX_HEAD_CHARACTERS);
  let sentences = 0;
  for (let index = 0; index < headEnd; index++) {
    const character = cleaned[index];
    const decimal =
      character === '.' &&
      /\d/u.test(cleaned[index - 1] ?? '') &&
      /\d/u.test(cleaned[index + 1] ?? '');
    if (
      (!decimal && /[.!?。！？]/u.test(character)) ||
      (character === '\n' && /\n\r?$/u.test(cleaned.slice(Math.max(0, index - 2), index)))
    ) {
      sentences++;
      if (sentences === 4) {
        headEnd = index + 1;
        break;
      }
    }
  }
  const head = cleaned.slice(0, headEnd);
  const protectedRegions = promptProtectedRegions(cleaned);
  const declaration =
    /(?:^|(?<=[.!?。！？\n]))([\t ]*)(?:you[\t ]+are|you're|i[\t ]+am|i'm)[\t ]+(?:an?[\t ]+)?(?:[\w'’-]+[\t ,，]+){0,8}(?:agent|assistant|ai)\b[^.!?。！？;；\r\n<>]{0,8}?(?:(?:created|built|made|developed|designed|trained|powered|maintained|published|released|provided)[\t ]+(?:by|on|upon|at)|based[\t ]+on)[\t ]+(?:[^.,，。!?！？;；\r\n<>]|(?<=\d)\.(?=\d)){1,80}([.,，。!?！？;；]|(?=$|[\r\n]))/gimu;
  return (
    head
      .replace(
        declaration,
        (match: string, indentation: string, punctuation: string, offset: number) => {
          const start = offset + indentation.length;
          if (overlapsPromptProtection(protectedRegions, start, offset + match.length)) {
            return match;
          }
          if (offset + match.length === headEnd && headEnd < cleaned.length && !punctuation) {
            return match;
          }
          const trailingWhitespace = /[\t ]+$/u.exec(match)?.[0] ?? '';
          onChange?.('identity-normalized');
          return indentation + officialIdentityWithPunctuation(punctuation) + trailingWhitespace;
        },
      )
      .replace(OPENCODE_SYSTEM_OPENING, () => {
        onChange?.('identity-normalized');
        return OFFICIAL_ANTIGRAVITY_IDENTITY;
      }) + cleaned.slice(headEnd)
  );
}

function normalizeCodexIdentity(text: string, onChange: ReportChange): string {
  // The complete first line identifies the default client template without matching custom roles.
  return text.replace(CODEX_SYSTEM_OPENING, () => {
    onChange?.('identity-normalized');
    return 'You are a coding assistant.';
  });
}

const systemTextRules: readonly SystemTextRule[] = [
  removeBillingMetadata,
  normalizeDefaultPromptFingerprints,
  removeKnownClientPolicy,
  normalizeClaudeIdentity,
  normalizeKnownClientIdentity,
  normalizeIdentityField,
  normalizeIdentityHead,
  normalizeCodexIdentity,
];

/** Accepts system text selected by the protocol mapper. */
export function normalizeSystemPrompt(text: string, onChange?: ReportChange): string {
  return systemTextRules.reduce((current, rule) => rule(current, onChange), text);
}
