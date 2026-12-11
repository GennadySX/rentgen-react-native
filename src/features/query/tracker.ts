import type { Connection } from '../../core/connection';
import { g } from '../../utils/global';
import { formatArg, toJSON } from '../../utils/serialize';

const MAX_QUERIES = 500;

export type QueryInfo = {
  hash: string;
  key: unknown;
  status: string;
  fetchStatus: string;
  observers: number;
  stale: boolean;
  updatedAt: number;
  errorUpdatedAt: number;
  error: string;
  data: unknown;
};

export function describeQuery(query: any): QueryInfo {
  const state = query.state || {};
  let stale = false;
  try {
    stale = typeof query.isStale === 'function' ? !!query.isStale() : false;
  } catch (e) {
  }
  return {
    hash: String(query.queryHash),
    key: toJSON(query.queryKey, 6),
    status: String(state.status || ''),
    fetchStatus: String(state.fetchStatus || ''),
    observers: typeof query.getObserversCount === 'function' ? query.getObserversCount() : 0,
    stale,
    updatedAt: state.dataUpdatedAt || 0,
    errorUpdatedAt: state.errorUpdatedAt || 0,
    error: state.error ? formatArg(state.error) : '',
    data: toJSON(state.data, 6),
  };
}

export class QueryTracker {
  private readonly connection: Connection;
  private client: any = null;
  private unsubscribe: (() => void) | null = null;
  private timer: any = null;

  constructor(connection: Connection) {
    this.connection = connection;
  }

  track(client: any): () => void {
    if (this.unsubscribe) this.unsubscribe();
    this.client = client;
    const cache = client && typeof client.getQueryCache === 'function' ? client.getQueryCache() : null;
    if (cache && typeof cache.subscribe === 'function') {
      const off = cache.subscribe(() => this.schedule());
      this.unsubscribe = typeof off === 'function' ? off : null;
    }
    this.schedule();
    return () => {
      if (this.unsubscribe) this.unsubscribe();
      this.unsubscribe = null;
      this.client = null;
    };
  }

  schedule(): void {
    if (this.timer) return;
    this.timer = g.setTimeout(() => {
      this.timer = null;
      this.push();
    }, 150);
  }

  push(): void {
    if (!this.client) {
      this.connection.emit({ t: 'query.list', queries: [], error: 'TanStack Query is not tracked: call rentgen.trackQueryClient(queryClient)' });
      return;
    }
    const all = this.client.getQueryCache().getAll();
    const queries = all.slice(0, MAX_QUERIES).map(describeQuery);
    this.connection.emit({ t: 'query.list', queries, total: all.length, ts: Date.now() });
  }

  private find(hash: string): any {
    if (!this.client) return null;
    return this.client.getQueryCache().getAll().find((q: any) => q.queryHash === hash) || null;
  }

  async act(action: string, hash: string): Promise<void> {
    const name = 'query.' + action;
    try {
      if (!this.client) throw new Error('TanStack Query is not tracked');
      if (action === 'invalidateAll') {
        await this.client.invalidateQueries();
        this.connection.result(name, true, 'all');
        return;
      }
      const query = this.find(hash);
      if (!query) throw new Error('Query not found: ' + hash);
      const filters = { queryKey: query.queryKey, exact: true };
      if (action === 'invalidate') await this.client.invalidateQueries(filters);
      else if (action === 'refetch') await this.client.refetchQueries(filters);
      else if (action === 'reset') await this.client.resetQueries(filters);
      else if (action === 'remove') this.client.removeQueries(filters);
      else throw new Error('Unknown action ' + action);
      this.connection.result(name, true, hash);
    } catch (e) {
      this.connection.result(name, false, formatArg(e));
    }
    this.schedule();
  }
}
