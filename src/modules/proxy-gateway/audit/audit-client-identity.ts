import { z } from 'zod';
import { sql, type SQLWrapper } from 'drizzle-orm';
import {
  codingToolChatScope,
  scopedChatToolIds,
} from '../connection-profiles/builtin-coding-tools';

export const AuditClientSchema = z.enum([
  'claude-code',
  'codex',
  'opencode',
  'gemini-cli',
  ...scopedChatToolIds,
  'antigravity',
  'curl',
]);

/** Group known client agents without returning the raw request header. */
export function observedAuditClient(headers: SQLWrapper, url: SQLWrapper) {
  const agent = sql`lower(CASE WHEN json_valid(${headers}) THEN json_extract(${headers},'$."user-agent"') END)`;
  const scopedClients = scopedChatToolIds.map(
    (id) => sql`WHEN ${url} GLOB ${`${codingToolChatScope(id)}/v1/*`} THEN ${id}`,
  );
  return sql<string | null>`CASE
    ${sql.join(scopedClients, sql` `)}
    WHEN ${agent} LIKE '%claude-code%' OR ${agent} LIKE '%claude-cli%' THEN 'claude-code'
    WHEN ${agent} LIKE '%codex%' THEN 'codex'
    WHEN ${agent} LIKE '%opencode%' THEN 'opencode'
    WHEN ${agent} LIKE '%gemini-cli%' THEN 'gemini-cli'
    WHEN ${agent} LIKE '%openclaw%' THEN 'openclaw'
    WHEN ${agent} LIKE '%hermes-agent%' THEN 'hermes'
    WHEN ${agent} LIKE '%antigravity%' THEN 'antigravity'
    WHEN ${agent} LIKE 'curl/%' THEN 'curl'
  END`;
}
