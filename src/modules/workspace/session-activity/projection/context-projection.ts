import type {
  SessionActivityContextCategory,
  SessionActivityModelContextSchema,
} from '../contracts';
import type { z } from 'zod';
import { contextModelLabel, isOrchestratorModel } from '../session-model';
import type { ConversationDatabase, GenerationRecord } from '../storage/conversation-database';

type ModelContext = z.output<typeof SessionActivityModelContextSchema>;

type Category = SessionActivityContextCategory;
type TranscriptCategory = 'user-messages' | 'model-replies' | 'tool-results' | 'checkpoint-summary';

export interface SessionContextWindow {
  usedTokens: number;
  maxTokens: number | null;
  categories: Category[];
  compactedPending: boolean;
  preCompactPercent: number | null;
  inputTokens: number;
  cacheReadTokens: number;
  hasOrchestrator: boolean;
  models: ModelContext[];
  compactions: number;
}

export interface SessionContextProjection {
  contextWindow: SessionContextWindow;
  latestModel: string | undefined;
}

const transcriptCategory: ReadonlyMap<string, TranscriptCategory> = new Map([
  ['USER_INPUT', 'user-messages'],
  ['PLANNER_RESPONSE', 'model-replies'],
  ['GENERIC', 'tool-results'],
  ['RUN_COMMAND', 'tool-results'],
  ['VIEW_FILE', 'tool-results'],
  ['CHECKPOINT', 'checkpoint-summary'],
]);

function usageOf(generation: GenerationRecord | undefined, fallback = 0): number {
  const actual = generation?.providerInputTokens ?? 0;
  return actual > 0 ? actual : (generation?.context?.usedTokens ?? fallback);
}

function capacity(generation: GenerationRecord | undefined, used: number): number | null {
  const reported = generation?.context?.maxTokens ?? 0;
  return reported > 0 && used <= reported ? reported : null;
}

function labeledGroups(generation: GenerationRecord | undefined, compacted: boolean): Category[] {
  const groups: Category[] = [];
  for (const group of generation?.context?.categories ?? []) {
    const { key, kind, tokens, children } = group;
    if (tokens <= 0 || (compacted && (kind === 'chat-messages' || kind === 'messages'))) {
      continue;
    }
    if (kind === 'system-prompt') {
      const skills = children.find((child) => child.kind === 'skills')?.tokens ?? 0;
      groups.push({ key, kind, tokens: tokens - skills });
      groups.push({ key: key + ':skills', kind: 'skills', tokens: skills });
      continue;
    }
    if (kind === 'client') {
      groups.push({ key, kind, label: group.label, tokens });
      continue;
    }
    if (kind === 'tools' || kind === 'skills') {
      groups.push({ key, kind, tokens });
      continue;
    }
    if (kind === 'messages') {
      groups.push({ key, kind: 'chat-messages', tokens });
      continue;
    }
    const counts = new Map<TranscriptCategory, number>();
    let matched = 0;
    for (const child of children) {
      const category = transcriptCategory.get(child.kind);
      if (category && child.tokens > 0) {
        matched += child.tokens;
        counts.set(category, (counts.get(category) ?? 0) + child.tokens);
      }
    }
    if (matched > 0 && matched <= tokens) {
      for (const [category, used] of counts) {
        groups.push({ key: key + ':' + category, kind: category, tokens: used });
      }
      groups.push({ key, kind, tokens: tokens - matched });
      continue;
    }
    groups.push({ key, kind, tokens });
  }
  return groups.filter(({ tokens }) => tokens > 0);
}

function apportion(groups: Category[], used: number): Category[] {
  const weight = groups.reduce((sum, group) => sum + group.tokens, 0);
  if (weight <= 0) {
    return used > 0 ? [{ key: 'input', kind: 'input', tokens: used }] : [];
  }
  const projected = groups.map((group, index) => {
    const share = (group.tokens * used) / weight;
    const tokens = Math.floor(share);
    return { index, remainder: share - tokens, tokens };
  });
  const ranked = [...projected].sort((a, b) => b.remainder - a.remainder);
  const remainder = Math.round(used - projected.reduce((sum, share) => sum + share.tokens, 0));
  for (let i = 0; i < remainder; i += 1) {
    ranked[i % ranked.length].tokens += 1;
  }
  return groups.map((group, index) => ({ ...group, tokens: projected[index].tokens }));
}

function modelContextHistory(
  records: readonly GenerationRecord[],
  checkpointCount: number,
  pending: { usedTokens: number; maxTokens: number | null } | null,
) {
  const withUsage = records.filter((row) => row.modelName.trim() && usageOf(row) > 0);
  const execution = withUsage.find((row) => row.executionModelEnum)?.executionModelEnum;
  const hasOrchestrator =
    Boolean(execution) ||
    withUsage.some((row) => row.role !== '' || isOrchestratorModel(row.modelName));
  const history = new Map<string, ModelContext>();
  let lastKey: string | undefined;
  for (const row of withUsage) {
    const role = hasOrchestrator
      ? row.role || (execution && execution === row.modelEnum ? 'execution' : 'planner')
      : '';
    const shortName = contextModelLabel(row.modelName);
    const key = role + ':' + shortName.toLowerCase();
    const previous = history.get(key);
    const usedTokens = usageOf(row);
    const dropped =
      previous !== undefined &&
      usedTokens < previous.usedTokens * 0.72 &&
      previous.usedTokens - usedTokens > 30_000;
    history.set(key, {
      key,
      shortName,
      role,
      usedTokens,
      maxTokens: capacity(row, usedTokens) ?? previous?.maxTokens ?? null,
      compactions: (previous?.compactions ?? 0) + Number(dropped),
      isCurrent: false,
    });
    lastKey = key;
  }
  const compactions = Math.max(
    checkpointCount,
    [...history.values()].reduce((total, row) => total + row.compactions, 0),
  );
  const models = [...history.values()].map((row) => {
    const isCurrent = row.key === lastKey;
    return {
      ...row,
      isCurrent,
      compactions: history.size === 1 ? compactions : row.compactions,
      ...(isCurrent && pending
        ? { usedTokens: pending.usedTokens, maxTokens: pending.maxTokens ?? row.maxTokens }
        : {}),
    };
  });
  return { hasOrchestrator, models, compactions };
}

export function projectSessionContext(
  database: ConversationDatabase | null,
  fallbackInput: { inputTokens: number; cacheReadTokens: number },
): SessionContextProjection {
  const records = database?.generations ?? [];
  const latest = records.findLast(
    (row) => row.context !== null || (row.providerInputTokens ?? 0) > 0,
  );
  const base = usageOf(latest, fallbackInput.inputTokens + fallbackInput.cacheReadTokens);
  const checkpoint = database?.latestCheckpoint;
  const lastStep = latest?.stepIndices.reduce((last, next) => Math.max(last, next), -1) ?? -1;
  let groups = labeledGroups(latest, false);
  let usedTokens = base;
  let compactedPending = false;
  if (checkpoint && lastStep >= 0 && checkpoint.stepIndex > lastStep && base > 0) {
    const summary = checkpoint.summaryTokens || Math.min(Math.round(base * 0.12), 12_000);
    const fixed = labeledGroups(latest, true);
    const overhead = fixed.length
      ? fixed.reduce((sum, group) => sum + group.tokens, 0)
      : Math.min(Math.round(base * 0.12), 18_000);
    if (overhead + summary < base) {
      usedTokens = overhead + summary;
      compactedPending = true;
      groups = fixed.length
        ? [...fixed, { key: 'messages-compacted', kind: 'chat-messages', tokens: summary }]
        : [];
    }
  }
  const maxTokens = capacity(latest, usedTokens);
  const before = compactedPending ? capacity(latest, base) : null;
  const contextWindow = {
    usedTokens,
    maxTokens,
    categories: apportion(groups, usedTokens),
    compactedPending,
    preCompactPercent: before ? Math.round((base / before) * 1000) / 10 : null,
    inputTokens: latest?.inputTokens ?? fallbackInput.inputTokens,
    cacheReadTokens: latest?.cacheReadTokens ?? fallbackInput.cacheReadTokens,
    ...modelContextHistory(
      records,
      database?.checkpointSteps.length ?? 0,
      compactedPending ? { usedTokens, maxTokens } : null,
    ),
  };
  return { contextWindow, latestModel: latest?.modelName };
}
