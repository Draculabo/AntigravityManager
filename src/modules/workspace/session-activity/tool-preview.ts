import { redactEmbeddedCredentials } from '@/shared/observability/sentryPrivacy';
import type { SessionActivityToolPreview } from './contracts';
import { readClientSession } from './session-reader';

const sensitiveNames = new Set([
  '.env',
  '.aws',
  '.ssh',
  '.gnupg',
  '.npmrc',
  '.netrc',
  'id_rsa',
  'id_ed25519',
]);
const credentialNames = new Set(['auth', 'credential', 'credentials', 'secret', 'secrets']);
const configExtensions = new Set(['json', 'toml', 'ini', 'yaml', 'yml']);
const privateKeyExtensions = new Set(['key', 'pem', 'p12', 'pfx']);
const exampleEnvironments = new Set(['.env.example', '.env.sample', '.env.template']);

function isSensitiveToolPath(path: string): boolean {
  const segments = path.toLowerCase().replaceAll('\\', '/').split('/');
  if (exampleEnvironments.has(segments.at(-1) ?? '')) {
    return false;
  }
  return segments.some((name) => {
    if (sensitiveNames.has(name) || credentialNames.has(name) || name.startsWith('.env.')) {
      return true;
    }
    const dot = name.lastIndexOf('.');
    if (dot <= 0) {
      return false;
    }
    const extension = name.slice(dot + 1);
    return (
      privateKeyExtensions.has(extension) ||
      (credentialNames.has(name.slice(0, dot)) && configExtensions.has(extension))
    );
  });
}

function containsPrivateKey(output: string): boolean {
  return output
    .toUpperCase()
    .split('-----BEGIN ')
    .slice(1)
    .some((section) => {
      const suffix = section.indexOf('-----');
      if (suffix === -1) {
        return false;
      }
      const keyType = section.slice(0, suffix);
      return (
        keyType.endsWith('PRIVATE KEY') &&
        [...keyType].every(
          (character) => character === ' ' || (character >= 'A' && character <= 'Z'),
        )
      );
    });
}

const outputHeadings = new Set(['final output', 'output', 'command output']);
const metadataHeadings = new Set(['command', 'command line', 'working directory', 'cwd']);

function commandOutput(output: string): string {
  let cleaned = '';
  let retained = 0;
  let lineStart = 0;
  for (let cursor = 0; cursor <= output.length; cursor += 1) {
    if (cursor < output.length && !'\r\n\u2028\u2029'.includes(output[cursor])) {
      continue;
    }
    const line = output.slice(lineStart, cursor);
    const colon = line.indexOf(':');
    if (colon !== -1) {
      const heading = line.slice(0, colon).toLowerCase();
      if (outputHeadings.has(heading.trimStart())) {
        return output.slice(lineStart + colon + 1).trimStart();
      }
      if (lineStart >= retained && metadataHeadings.has(heading)) {
        cleaned += output.slice(retained, lineStart);
        retained = cursor;
        while (retained < output.length && output[retained] !== '\r' && output[retained] !== '\n') {
          retained += 1;
        }
        if (output[retained] === '\r') {
          retained += 1;
        }
        if (output[retained] === '\n') {
          retained += 1;
        }
      }
    }
    lineStart = cursor + 1;
  }
  return cleaned + output.slice(retained);
}

function isWordCharacter(character: string): boolean {
  return (
    character === '_' ||
    (character >= '0' && character <= '9') ||
    (character >= 'A' && character <= 'Z') ||
    (character >= 'a' && character <= 'z')
  );
}

const credentialLabels = [
  'TOKEN',
  'SECRET',
  'PASSWORD',
  'APIKEY',
  'API_KEY',
  'API-KEY',
  'PRIVATEKEY',
  'PRIVATE_KEY',
  'PRIVATE-KEY',
];

function maskCredentialAssignments(text: string): string {
  let masked = '';
  let retained = 0;
  for (let separator = 0; separator < text.length; separator += 1) {
    if (text[separator] !== '=' && text[separator] !== ':') {
      continue;
    }
    let end = separator;
    while (end > retained && !text.charAt(end - 1).trim()) {
      end -= 1;
    }
    let start = end;
    while (start > retained) {
      const character = text.charAt(start - 1);
      if (!isWordCharacter(character) && character !== '.' && character !== '-') {
        break;
      }
      start -= 1;
    }
    if (start > retained && text.charAt(start - 1).trim()) {
      continue;
    }
    const label = text.slice(start, end).toUpperCase();
    if (!credentialLabels.some((credential) => label.includes(credential))) {
      continue;
    }
    masked += `${text.slice(retained, separator + 1)} [REDACTED]`;
    retained = separator + 1;
    while (retained < text.length && text[retained] !== '\r' && text[retained] !== '\n') {
      retained += 1;
    }
    separator = retained;
  }
  return masked + text.slice(retained);
}

const providerKeyFormats = [
  { prefix: 'sk-', minLength: 16, hyphens: true },
  { prefix: 'AIza', minLength: 25, hyphens: true },
  ...['ghp_', 'gho_', 'ghu_', 'ghs_', 'ghr_'].map((prefix) => ({
    prefix,
    minLength: 16,
    hyphens: false,
  })),
];

function endOfToken(text: string, start: number, hyphens: boolean): number {
  let end = start;
  while (isWordCharacter(text.charAt(end)) || (hyphens && text[end] === '-')) {
    end += 1;
  }
  return end;
}

function atWordBoundary(text: string, end: number): number {
  while (text[end - 1] === '-') {
    end -= 1;
  }
  return end;
}

function providerCredentialEnd(text: string, start: number): number {
  const format = providerKeyFormats.find(({ prefix }) => text.startsWith(prefix, start));
  if (format) {
    const valueStart = start + format.prefix.length;
    const end = atWordBoundary(text, endOfToken(text, valueStart, format.hyphens));
    return end - valueStart >= format.minLength ? end : start;
  }
  if (!text.startsWith('eyJ', start)) {
    return start;
  }
  const header = start + 3;
  const firstDot = endOfToken(text, header, true);
  if (firstDot === header || text[firstDot] !== '.') {
    return start;
  }
  const body = firstDot + 1;
  const secondDot = endOfToken(text, body, true);
  if (secondDot === body || text[secondDot] !== '.') {
    return start;
  }
  const signature = secondDot + 1;
  const end = atWordBoundary(text, endOfToken(text, signature, true));
  return end > signature ? end : start;
}

function maskProviderCredentials(text: string): string {
  let masked = '';
  let retained = 0;
  for (let start = 0; start < text.length; start += 1) {
    if (isWordCharacter(text.charAt(start - 1))) {
      continue;
    }
    const end = providerCredentialEnd(text, start);
    if (end > start) {
      masked += `${text.slice(retained, start)}[REDACTED]`;
      retained = end;
      start = end - 1;
    }
  }
  return masked + text.slice(retained);
}

function toolPreviewText(output: string, command: boolean): string {
  const text = redactEmbeddedCredentials(command ? commandOutput(output) : output);
  return maskProviderCredentials(maskCredentialAssignments(text)).trim().slice(0, 1600);
}

export function readClientToolPreview(
  appDataDir: string,
  id: string,
  toolId: string,
): SessionActivityToolPreview {
  const loaded = readClientSession(appDataDir, id, 'detail');
  const call = loaded?.turns
    .find((turn) => turn.toolCalls.some((entry) => entry.id === toolId))
    ?.toolCalls.find((entry) => entry.id === toolId);
  if (!call?.outputPreview.trim()) {
    return { state: 'unavailable' };
  }
  if (
    ((call.groupKey === 'reads' || call.groupKey === 'edits') &&
      typeof call.detailTitle === 'string' &&
      isSensitiveToolPath(call.detailTitle)) ||
    containsPrivateKey(call.outputPreview)
  ) {
    return { state: 'sensitive' };
  }
  const preview = toolPreviewText(call.outputPreview, call.groupKey === 'commands');
  return preview ? { state: 'available', text: preview } : { state: 'unavailable' };
}
