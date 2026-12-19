import { expect, it } from 'vitest';
import { buildPreview } from '@/modules/app-shell/diagnosis/preview';

const environment = {
  appVersion: '1',
  platform: 'win32',
  architecture: 'x64',
  osVersion: 'test',
  electronVersion: 'test',
  nodeVersion: 'test',
};

it('keeps useful failure details and excludes private data before preview', () => {
  const details = [
    'Client sign-in failed',
    'name@example.invalid',
    'https://example.invalid/callback?code=hidden',
    'C:\\Users\\hidden\\Documents\\private',
    'Cookie: a=hidden; second=private',
    'Authorization: Bearer hidden',
    'github_pat_hidden',
    'Stage: authorization',
  ].join('\n');
  const result = buildPreview('error', details, environment, [], true);
  expect(result.redactions.sort()).toEqual(['credentials', 'email', 'links', 'paths']);
  expect(result.sections[0].text).toContain('Client sign-in failed');
  expect(result.sections[0].text).toContain('Stage: authorization');
  expect(JSON.stringify(result)).not.toMatch(
    /example\.invalid|hidden|Documents|second=|github_pat/,
  );
});

it('includes the most recent sanitized rows for each available source and marks gaps', () => {
  const result = buildPreview(
    'settings',
    '',
    environment,
    [
      {
        role: 'app',
        missing: false,
        text: Array.from({ length: 205 }, (_, i) => 'line ' + i).join('\n'),
        truncated: false,
        records: 205,
        removed: 2,
      },
      { role: 'core', missing: true, text: '', truncated: false, records: 0, removed: 0 },
    ],
    false,
  );
  expect(result.sections.map((s) => s.key)).toEqual(['environment', 'status', 'logs']);
  expect(result.sections[2].text.split('\n').slice(0, 2)).toEqual(['app', 'line 5']);
  expect(result.sections[2].text.endsWith('line 204')).toBe(true);
  expect(JSON.parse(result.sections[1].text).logSources[1].missing).toBe(true);
});
