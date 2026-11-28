import { basename } from 'node:path';
import type { ConversationDatabase } from '../storage/conversation-database';
import type { TranscriptStep } from '../storage/transcript-reader';
import { elapsedMilliseconds, parseTimestamp } from './transcript-timing';

export interface ProjectedToolCall {
  id: string;
  toolName: string;
  groupKey: 'commands' | 'reads' | 'edits' | 'searches' | 'other';
  itemLabel: string;
  detailTitle: string;
  startedAtIso: string | null;
  completedAtIso: string | null;
  durationMs: number | null;
  outputPreview: string;
}

type ToolArguments = TranscriptStep['tool_calls'][number]['args'];

export function stringArgument(args: ToolArguments, ...names: string[]): string | undefined {
  for (const key of names) {
    const raw = args[key];
    if (typeof raw !== 'string' || !raw) {
      continue;
    }
    if (raw[0] === '"') {
      try {
        const value: unknown = JSON.parse(raw);
        if (typeof value === 'string' && value) {
          return value;
        }
      } catch {
        return raw;
      }
    }
    return raw;
  }
  return undefined;
}

const toolGroups = [
  { key: 'commands', names: ['run_command', 'command_status'] },
  { key: 'reads', names: ['read_file', 'view_file', 'list_dir'] },
  { key: 'edits', names: ['write_file', 'edit_file', 'replace_file'] },
  { key: 'searches', names: ['search', 'find_by_name'] },
] as const;

const resultTimeLabels = ['Created At:', 'Completed At:'] as const;
type ResultTimeLabel = (typeof resultTimeLabels)[number];
const maxPreviewLength = 1600;

function isLineBreak(character: string | undefined): boolean {
  return character === '\r' || character === '\n';
}

function lineEnd(content: string, start: number): number {
  let end = start;
  while (end < content.length && !isLineBreak(content[end])) {
    end += 1;
  }
  return end;
}

function resultTime(content: string, label: ResultTimeLabel) {
  const index = content.indexOf(label);
  if (index < 0) {
    return null;
  }
  const value = content.slice(index + label.length).trimStart();
  return parseTimestamp(value.slice(0, lineEnd(value, 0)));
}

function resultPreview(content: string): string {
  let preview = '';
  let start = 0;
  while (start < content.length && preview.length < maxPreviewLength) {
    const end = lineEnd(content, start);
    const isTimestamp =
      end < content.length && resultTimeLabels.some((label) => content.startsWith(label, start));
    if (!isTimestamp) {
      preview += content.slice(start, end + 1);
    }
    start = end + 1;
    if (isTimestamp) {
      while (isLineBreak(content[start])) {
        start += 1;
      }
    }
  }
  return preview.slice(0, maxPreviewLength);
}

export function projectToolCalls(
  steps: readonly TranscriptStep[],
  position: number,
  database: ConversationDatabase | null,
) {
  const planner = steps[position];
  return planner.tool_calls.map((call, index) => {
    const toolName = call.name || 'tool';
    const groupKey =
      toolGroups.find(({ names }) => names.some((name) => toolName.includes(name)))?.key ?? 'other';
    const path = stringArgument(call.args, 'Path', 'AbsolutePath', 'DirectoryPath', 'TargetFile');
    const command = stringArgument(call.args, 'CommandLine');
    let label: string | undefined;
    switch (groupKey) {
      case 'commands':
        label = stringArgument(call.args, 'toolSummary') ?? command;
        break;
      case 'reads':
      case 'edits':
        label = path ? basename(path.replaceAll('\\', '/')) : undefined;
        break;
      case 'searches':
        label = stringArgument(call.args, 'query', 'Query', 'Pattern');
        break;
      default:
        break;
    }
    const following = steps[position + index + 1];
    const text = following?.type === 'GENERIC' ? (following.content ?? '') : '';
    const timing = following ? database?.times.get(following.step_index) : undefined;
    const start = timing?.startedMs ?? resultTime(text, 'Created At:');
    const end = timing?.completedMs ?? resultTime(text, 'Completed At:');
    const tool: ProjectedToolCall = {
      id: 'step-' + planner.step_index + '-tool-' + index,
      toolName,
      groupKey,
      itemLabel: label || toolName,
      detailTitle: command ?? path ?? JSON.stringify(call.args),
      startedAtIso: start === null ? null : new Date(start).toISOString(),
      completedAtIso: end === null ? null : new Date(end).toISOString(),
      durationMs: elapsedMilliseconds(start, end),
      outputPreview: resultPreview(text),
    };
    return { tool, start, end };
  });
}
