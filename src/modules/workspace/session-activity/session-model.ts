import { getPublicModelIdForDisplayName } from '@/modules/proxy-gateway/model-reference';

const claudeFamilies = new Set(['opus', 'sonnet', 'haiku']);
const geminiTiers = ['hydrogen', 'neon', 'argon', 'carbon'];
const modelEfforts = new Set(['extra-high', 'low', 'medium', 'high', 'xhigh', 'max', 'minimal']);
const contextEfforts = new Set(['high', 'xhigh', 'medium', 'low', 'trial', 'n']);

function words(label: string): string[] {
  const result: string[] = [];
  let word = '';
  for (const character of label) {
    if (character.trim()) {
      word += character;
    } else if (word) {
      result.push(word);
      word = '';
    }
  }
  if (word) {
    result.push(word);
  }
  return result;
}

function modelWords(label: string): string[] {
  return words(label.toLowerCase().replaceAll('-', ' ').replaceAll('(', ' ').replaceAll(')', ' '));
}

function withoutQualifiers(label: string, separator: string): string {
  let start = label.indexOf('(');
  while (start !== -1) {
    const end = label.indexOf(')', start + 1);
    if (end === -1) {
      break;
    }
    const before = label.slice(0, start);
    const after = label.slice(end + 1);
    label = separator ? before.trimEnd() + separator + after.trimStart() : before + after;
    start = label.indexOf('(', start > 0 ? start - 1 : 0);
  }
  return label.trim();
}

function titleCase(word: string): string {
  return word[0].toUpperCase() + word.slice(1);
}

function numericVersion(value: string): boolean {
  const parts = value.split('.');
  return parts.length <= 2 && parts.every(isDigits);
}

function afterModelPrefix(label: string, prefix: string): string {
  let cursor = prefix.length;
  while (cursor < label.length && (label[cursor] === '-' || !label[cursor].trim())) {
    cursor += 1;
  }
  return label.slice(cursor);
}

function isDigits(part: string): boolean {
  return part.length > 0 && Array.from(part).every((digit) => digit >= '0' && digit <= '9');
}

function geminiLabel(label: string, startsAtBeginning = false) {
  const lower = label.toLowerCase();
  const start = lower.indexOf('gemini');
  const prefixEnd = start + 'gemini'.length;
  const separator = lower[prefixEnd];
  if (
    start === -1 ||
    (startsAtBeginning && (start !== 0 || (separator?.trim() && separator !== '-')))
  ) {
    return undefined;
  }
  const [version, family, suffix] = modelWords(lower.slice(prefixEnd));
  return version && numericVersion(version) && family ? { version, family, suffix } : undefined;
}

function claudeLabel(label: string) {
  const lower = label.toLowerCase();
  const start = lower.indexOf('claude');
  if (start === -1) {
    return undefined;
  }
  const [family, version, minor] = modelWords(lower.slice(start + 'claude'.length));
  return claudeFamilies.has(family) ? { family, version, minor } : undefined;
}

function normalizedModelId(label: string): string {
  const parts = words(withoutQualifiers(label, '').toLowerCase()).join('-').split('-');
  const claude = parts.indexOf('claude');
  const version = parts[claude + 2];
  if (claude >= 0 && claudeFamilies.has(parts[claude + 1]) && version && numericVersion(version)) {
    parts[claude + 2] = version.replace('.', '-');
  }
  return parts.join('-');
}

function withoutSuffix(model: string, suffixes: ReadonlySet<string>): string {
  const lower = model.toLowerCase();
  for (const suffix of suffixes) {
    if (lower.endsWith('-' + suffix)) {
      return model.slice(0, -suffix.length - 1);
    }
  }
  return model;
}

export function isOrchestratorModel(label: string): boolean {
  return label.toLowerCase().includes('orchestrator');
}

function orchestratorVariant(label: string): string | undefined {
  if (!label.startsWith('orchestrator')) {
    return undefined;
  }
  const suffix = label.slice('orchestrator'.length);
  const variant = suffix.trimStart();
  if (variant.startsWith('(') && variant.indexOf(')') === variant.length - 1) {
    return variant.slice(1, -1);
  }
  return !suffix[0]?.trim() ? variant : undefined;
}

export function sessionPriceModel(label: string, role?: string): string {
  if (!isOrchestratorModel(label)) {
    return getPublicModelIdForDisplayName(label) ?? normalizedModelId(label);
  }
  const lower = label.trim().toLowerCase();
  if (role === 'execution' && lower.startsWith('orchestrator')) {
    return 'gemini-4-hydrogen';
  }
  const claude = claudeLabel(lower);
  if (claude?.version && numericVersion(claude.version)) {
    if (claude.version.includes('.')) {
      return `claude-${claude.family}-${claude.version.replace('.', '-')}`;
    }
    if (claude.minor && isDigits(claude.minor)) {
      return `claude-${claude.family}-${claude.version}-${claude.minor}`;
    }
  }
  const gemini = geminiLabel(lower);
  if (gemini?.family === 'flash') {
    return `gemini-${gemini.version}-flash`;
  }
  const tier = geminiTiers.find((name) => lower.includes(name));
  return `gemini-4-${tier ?? (role === 'execution' ? 'hydrogen' : 'carbon')}`;
}

export function sessionModelFamily(label: string): string {
  const variant = orchestratorVariant(label.trim().toLowerCase());
  const family = withoutSuffix(normalizedModelId(variant ?? label), modelEfforts);
  if (variant === undefined) {
    return family;
  }
  if (family.includes('claude')) {
    return 'orchestrator-' + (family.endsWith('-thinking') ? family.slice(0, -9) : family);
  }
  const tier = geminiTiers.find((name) => family.endsWith(name)) ?? family;
  return !tier || tier === 'carbon' ? 'gemini-pro-orchestrator' : 'gemini-pro-orchestrator-' + tier;
}

export function contextModelLabel(label: string): string {
  const clean = withoutQualifiers(label, ' ');
  const gemini = geminiLabel(clean, true);
  if (gemini?.version === '4') {
    return titleCase(gemini.family);
  }
  if (gemini && (gemini.family === 'pro' || gemini.family === 'flash')) {
    return gemini.version + ' ' + titleCase(gemini.family);
  }
  return withoutSuffix(clean, contextEfforts) || label.trim();
}

const geminiFamilies = new Set([
  'flash',
  'pro',
  'ultra',
  'nano',
  'lite',
  'mini',
  'exp',
  'thinking',
]);
const subagentSuffixes = new Set([
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'minimal',
  'thinking',
  'preview',
  'exp',
]);

export function subagentModelLabel(model: string): string {
  const label = words(withoutQualifiers(model, ' ')).join(' ');
  const lower = label.toLowerCase();
  if (isOrchestratorModel(label)) {
    const gemini = lower.startsWith('gemini') ? afterModelPrefix(label, 'gemini') : '';
    return (
      (gemini.toLowerCase().startsWith('pro') ? afterModelPrefix(gemini, 'pro') : label) ||
      'Orchestrator'
    );
  }
  const gemini = geminiLabel(label);
  if (gemini) {
    const { version, family, suffix } = gemini;
    if (!geminiFamilies.has(family)) {
      return titleCase(family);
    }
    const shortName = version + ' ' + titleCase(family);
    return suffix && !subagentSuffixes.has(suffix)
      ? shortName + ' ' + titleCase(suffix)
      : shortName;
  }
  const claude = claudeLabel(label);
  if (claude) {
    return claude.version && numericVersion(claude.version)
      ? titleCase(claude.family) + ' ' + claude.version
      : titleCase(claude.family);
  }
  if (lower.startsWith('gpt-') || lower.startsWith('gpt ')) {
    const suffix = afterModelPrefix(lower, 'gpt');
    if (suffix.startsWith('oss ') || suffix.startsWith('oss-')) {
      return 'GPT-OSS ' + afterModelPrefix(suffix, 'oss').toUpperCase();
    }
    return 'GPT-' + suffix.toUpperCase();
  }
  return label.slice(0, 18);
}
