import { randomUUID } from 'node:crypto';
import { redactDiagnosticText, redactLocalUserPaths } from '@/shared/observability/sentryPrivacy';
import type { BugReportEnvironment } from '../bug-report-environment';
import type { LogSource } from '../diagnostic-logs/schema';
import type { DiagnosisPreview } from './schema';

function cleanDetails(input: string, removed: Set<string>) {
  const links = input.replace(/\b[a-z][\w+.-]*:\/\/[^\s]+/gi, '[link]');
  if (links !== input) {
    removed.add('links');
  }
  const paths = redactLocalUserPaths(links).replace(
    /(?:[a-z]:[\\/]|\\\\|\/(?:home|Users|tmp|private|var|Volumes|mnt)\/)[^\r\n]*/gi,
    '[path]',
  );
  if (paths !== links) {
    removed.add('paths');
  }
  const emails = paths.replace(/\S+/g, (word) => (word.includes('@') ? '[email]' : word));
  if (emails !== paths) {
    removed.add('email');
  }
  const safe = redactDiagnosticText(emails)
    .replace(
      /^.*\b(?:cookie|authorization|password|secret|api[_-]?key|token|access[_-]?token|refresh[_-]?token|id[_-]?token|code_verifier)\b["']?[ \t]*[:=].*$/gim,
      '[private field]',
    )
    .replace(/\b(?:gh[pousr]_|github_pat_|sk-|AIza|ya29\.|eyJ)[\w./+-]+/g, '[credential]');
  if (safe !== emails) {
    removed.add('credentials');
  }
  return safe;
}

export function buildPreview(
  source: string,
  details: string,
  environment: BugReportEnvironment,
  logs: LogSource[],
  packaged: boolean,
): DiagnosisPreview {
  const removed = new Set<string>();
  const sections: DiagnosisPreview['sections'] = [];
  if (details.trim()) {
    sections.push({ key: 'error', text: cleanDetails(details, removed) });
  }
  sections.push({ key: 'environment', text: JSON.stringify(environment, null, 2) });
  const status = logs.map(({ role, missing, truncated, records, removed }) => ({
    role,
    missing,
    truncated,
    records,
    removed,
  }));
  sections.push({
    key: 'status',
    text: JSON.stringify({ source, packaged, logSources: status }, null, 2),
  });
  const lines = logs
    .filter((log) => log.text.trim())
    .map((log) => log.role + '\n' + log.text.trim().split('\n').slice(-200).join('\n'));
  if (lines.length) {
    sections.push({ key: 'logs', text: lines.join('\n').slice(0, 96000) });
  }
  return { id: randomUUID(), sections, redactions: [...removed] };
}
