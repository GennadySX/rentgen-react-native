import type { QueryAdapter, QueryEntry } from '../types';

function describe(query: any): QueryEntry {
  const state = query.state || {};
  let stale = false;
  try {
    stale = typeof query.isStale === 'function' ? !!query.isStale() : false;
  } catch (e) {
  }
  return {
    id: String(query.queryHash),
    key: query.queryKey,
    status: String(state.status || ''),
    fetchStatus: String(state.fetchStatus || ''),
    observers: typeof query.getObserversCount === 'function' ? query.getObserversCount() : 0,
    stale,
    updatedAt: state.dataUpdatedAt || 0,
    errorUpdatedAt: state.errorUpdatedAt || 0,
    error: state.error,
    data: state.data,
  };
}

export function tanstackAdapter(client: any): QueryAdapter {
  const all = (): any[] => client.getQueryCache().getAll();
  const filters = (id: string) => {
    const query = all().find((q) => String(q.queryHash) === id);
    if (!query) throw new Error('Query not found: ' + id);
    return { queryKey: query.queryKey, exact: true };
  };
  return {
    kind: 'tanstack',
    list: () => all().map(describe),
    subscribe: (changed) => client.getQueryCache().subscribe(() => changed()),
    actions: {
      invalidate: (id) => client.invalidateQueries(filters(id)),
      refetch: (id) => client.refetchQueries(filters(id)),
      reset: (id) => client.resetQueries(filters(id)),
      remove: (id) => client.removeQueries(filters(id)),
    },
    invalidateAll: () => client.invalidateQueries(),
  };
}
