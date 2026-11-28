import { redactDiagnosticText } from '@/shared/observability/sentryPrivacy';
import type { SessionActivityTool } from './contracts';
import type { SessionReaderToolCall } from './session-reader';

const MAX_MESSAGE_LENGTH = 24_000;

export function displayText(text: string, limit = MAX_MESSAGE_LENGTH): string | null {
  const trimmed = text.trim();
  if (!trimmed) {
    return null;
  }
  const redacted = redactDiagnosticText(trimmed);
  return redacted.length <= limit ? redacted : `${redacted.slice(0, limit)}…`;
}

function toolKind(name: string): 'mcp' | 'subagent' | 'tool' {
  const parts = name
    .toLowerCase()
    .replaceAll('sub_agent', 'subagent')
    .replaceAll('sub-agent', 'subagent')
    .replaceAll(':', '.')
    .replaceAll('_', '.')
    .replaceAll('-', '.')
    .split('.');
  if (parts.includes('mcp')) {
    return 'mcp';
  }
  if (parts.includes('subagent') || parts.includes('swarm')) {
    return 'subagent';
  }
  return 'tool';
}

export function projectToolCall(call: SessionReaderToolCall): SessionActivityTool {
  // The parser can use the full command as a label and retain the tool result.
  // The activity list sends the display summary and result availability through IPC.
  const hasDisplayDescription =
    call.itemLabel !== call.toolName &&
    (call.groupKey === 'reads' ||
      call.groupKey === 'edits' ||
      (call.groupKey === 'commands' && call.itemLabel !== call.detailTitle));
  return {
    id: call.id,
    label: displayText(call.toolName, 160) ?? 'tool',
    kind: toolKind(call.toolName),
    description: hasDisplayDescription ? displayText(call.itemLabel, 160) : null,
    startedAt: call.startedAtIso,
    completedAt: call.completedAtIso,
    durationMs: call.durationMs,
    outputRecorded: Boolean(call.outputPreview.trim()),
  };
}
