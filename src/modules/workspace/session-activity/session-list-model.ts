import type { SessionActivityRef, SessionActivityRow } from './contracts';

export const allSessions = 'all';
export interface SessionActivityFilters {
  account: string;
  client: string;
  search: string;
}

export const initialSessionFilters: SessionActivityFilters = {
  account: allSessions,
  client: allSessions,
  search: '',
};

export function referenceKey({ storage, id }: SessionActivityRef) {
  return `${storage}:${id}`;
}

export function workspaceLabel({ workspaceName, workspacePath }: SessionActivityRow) {
  return (
    workspaceName ??
    workspacePath?.replaceAll('\\', '/').split('/').filter(Boolean).at(-1) ??
    workspacePath
  );
}

export function filterSessionActivity(
  sessions: readonly SessionActivityRow[],
  { account, client, search }: SessionActivityFilters,
) {
  const accounts = new Map(sessions.map(({ account }) => [account?.toLowerCase() ?? '', account]));
  const clients = new Set<string>(sessions.map(({ client }) => client));
  const accountFilter = accounts.has(account) ? account : allSessions;
  const clientFilter = clients.has(client) ? client : allSessions;
  const needle = search.trim().toLocaleLowerCase();
  const visible = sessions.filter(
    (session) =>
      (accountFilter === allSessions || (session.account?.toLowerCase() ?? '') === accountFilter) &&
      (clientFilter === allSessions || session.client === clientFilter) &&
      (!needle ||
        [
          session.ref.id,
          session.title,
          session.workspacePath,
          session.workspaceName,
          session.account,
        ].some((label) => label?.toLocaleLowerCase().includes(needle))),
  );
  return { accounts, clients, accountFilter, clientFilter, visible };
}

export function groupSessionsByAccount(visible: readonly SessionActivityRow[]) {
  const groups = new Map<string, SessionActivityRow[]>();
  for (const session of visible) {
    const key = session.account?.toLowerCase() ?? '';
    const group = groups.get(key);
    if (group) {
      group.push(session);
    } else {
      groups.set(key, [session]);
    }
  }
  return groups;
}
