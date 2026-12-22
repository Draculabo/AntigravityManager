import { appendFile, mkdtemp, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createTranscriptCursor,
  readTranscriptStepsIncremental,
} from '@/modules/workspace/session-activity/storage/transcript-reader';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe('incremental transcript reader', () => {
  it('discards stale steps after a rewrite, rotation or truncation', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'agm-transcript-reader-'));
    directories.push(directory);
    const file = join(directory, 'transcript.jsonl');
    const cursor = createTranscriptCursor();
    const read = () => readTranscriptStepsIncremental(file, cursor).map((step) => step.content);
    const line = (content: string) =>
      JSON.stringify({ type: 'USER_INPUT', step_index: 0, content }) + '\n';
    await writeFile(file, line('old'));
    await utimes(file, 1, 1);
    expect(read()).toEqual(['old']);
    await writeFile(file, line('new'));
    expect(read()).toEqual(['new']);
    await writeFile(file, line('longer replacement'));
    expect(read()).toEqual(['longer replacement']);
    await rename(file, file + '.old');
    await writeFile(file, line('even longer replacement'));
    expect(read()).toEqual(['even longer replacement']);
    await writeFile(file, '');
    expect(read()).toEqual([]);
  });

  it('completes a split UTF-8 character on the next poll without duplicating the last line', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'agm-transcript-reader-'));
    directories.push(directory);
    const file = join(directory, 'transcript.jsonl');
    const cursor = createTranscriptCursor();
    const bytes = Buffer.from(JSON.stringify({ type: 'USER_INPUT', step_index: 0, content: '好' }));
    const cut = bytes.indexOf('好') + 1;
    await writeFile(file, bytes.subarray(0, cut));
    expect(readTranscriptStepsIncremental(file, cursor)).toEqual([]);
    await appendFile(file, bytes.subarray(cut));
    expect(readTranscriptStepsIncremental(file, cursor).map((step) => step.content)).toEqual([
      '好',
    ]);
    await appendFile(file, '\n');
    expect(readTranscriptStepsIncremental(file, cursor)).toHaveLength(1);
  });

  it('keeps the parsed prefix and consumes appended JSONL records', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'agm-transcript-reader-'));
    const file = join(directory, 'transcript.jsonl');
    directories.push(directory);
    const first = JSON.stringify({ type: 'USER_INPUT', content: 'first', step_index: 0 });
    const second = JSON.stringify({ type: 'GENERIC', content: '第二步', step_index: 1 });
    await writeFile(file, `${first}\n`);
    const cursor = createTranscriptCursor();
    expect(
      readTranscriptStepsIncremental(file, cursor).map(({ step_index }) => step_index),
    ).toEqual([0]);
    await appendFile(file, `${second}\n`);
    expect(
      readTranscriptStepsIncremental(file, cursor).map(({ step_index }) => step_index),
    ).toEqual([0, 1]);
    expect(readTranscriptStepsIncremental(file, cursor)).toHaveLength(2);
  });

  it('deduplicates an identical appended step while keeping a changed step with the same index', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'agm-transcript-reader-'));
    const file = join(directory, 'transcript.jsonl');
    directories.push(directory);
    const first = JSON.stringify({ type: 'GENERIC', content: 'same', step_index: 1 });
    const changed = JSON.stringify({ type: 'GENERIC', content: 'changed', step_index: 1 });
    const cursor = createTranscriptCursor();
    await writeFile(file, `${first}\n`);
    expect(readTranscriptStepsIncremental(file, cursor)).toHaveLength(1);
    await appendFile(file, `${first}\n${changed}\n`);
    expect(readTranscriptStepsIncremental(file, cursor).map(({ content }) => content)).toEqual([
      'same',
      'changed',
    ]);
  });
});
