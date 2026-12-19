import type { QueryClient } from '@tanstack/react-query';
import type { ServiceConfigSnapshot } from './service-config.schema';

/** A read started before the commit can otherwise replace the new snapshot on another page. */
export async function publishServiceConfig(client: QueryClient, snapshot: ServiceConfigSnapshot) {
  const queryKey = ['serviceConfig'];
  await client.cancelQueries({ queryKey, exact: true });
  client.setQueryData(queryKey, snapshot);
}
