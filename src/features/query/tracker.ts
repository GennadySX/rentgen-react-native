import type { Connection } from '../../core/connection';
import { g } from '../../utils/global';
import { formatArg, toJSON } from '../../utils/serialize';
import type { QueryAction, QueryAdapter, QueryEntry } from './types';

const MAX_QUERIES = 500;
const ACTIONS: QueryAction[] = ['invalidate', 'refetch', 'reset', 'remove'];
const PLAIN_KIND = 'tanstack';

type Source = {
  name: string;
  kind: string;
  adapter: QueryAdapter;
  stop: () => void;
};

function describe(source: Source, entry: QueryEntry): Record<string, unknown> {
  const available = ACTIONS.filter((action) => source.adapter.actions && source.adapter.actions[action]);
  return {
    hash: hashOf(source, entry.id),
    source: source.name,
    kind: source.kind,
    type: entry.type || 'query',
    title: entry.title || '',
    key: toJSON(entry.key === undefined ? entry.id : entry.key, 6),
    status: entry.status || 'success',
    fetchStatus: entry.fetchStatus || 'idle',
    observers: entry.observers,
    stale: !!entry.stale,
    updatedAt: entry.updatedAt || 0,
    errorUpdatedAt: entry.errorUpdatedAt || 0,
    error: entry.error ? formatArg(entry.error) : '',
    data: toJSON(entry.data, 6),
    actions: entry.actions ? available.filter((action) => entry.actions!.indexOf(action) >= 0) : available,
  };
}

function hashOf(source: Source, id: string): string {
  return source.kind === PLAIN_KIND && source.name === 'TanStack Query' ? id : source.name + ':' + id;
}

export class QueryTracker {
  private readonly connection: Connection;
  private readonly sources = new Map<string, Source>();
  private timer: any = null;
  private lastSent = '';

  constructor(connection: Connection) {
    this.connection = connection;
  }

  track(name: string, adapter: QueryAdapter): () => void {
    const previous = this.sources.get(name);
    if (previous) previous.stop();
    let off: (() => void) | void;
    let poll: any = null;
    const source: Source = {
      name,
      kind: adapter.kind || 'custom',
      adapter,
      stop: () => {
        if (typeof off === 'function') off();
        if (poll) g.clearInterval(poll);
      },
    };
    this.sources.set(name, source);
    if (adapter.subscribe) off = adapter.subscribe(() => this.schedule());
    if (adapter.pollMs) {
      poll = g.setInterval(() => {
        if (this.connection.open) this.push(false);
      }, adapter.pollMs);
      if (poll && typeof poll.unref === 'function') poll.unref();
    }
    this.schedule();
    return () => {
      if (this.sources.get(name) !== source) return;
      source.stop();
      this.sources.delete(name);
      this.schedule();
    };
  }

  schedule(): void {
    if (this.timer) return;
    this.timer = g.setTimeout(() => {
      this.timer = null;
      this.push(false);
    }, 150);
  }

  push(force = true): void {
    if (!this.connection.open) return;
    const queries: Record<string, unknown>[] = [];
    const sources: Record<string, unknown>[] = [];
    let total = 0;
    const share = Math.max(1, Math.floor(MAX_QUERIES / Math.max(1, this.sources.size)));
    this.sources.forEach((source) => {
      let error = '';
      let count = 0;
      try {
        const list = source.adapter.list();
        const entries = Array.isArray(list) ? list : list.entries;
        count = Array.isArray(list) ? list.length : list.total;
        for (const entry of entries.slice(0, share)) queries.push(describe(source, entry));
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
      total += count;
      sources.push({ name: source.name, kind: source.kind, total: count, error, invalidateAll: !!source.adapter.invalidateAll });
    });
    const message: Record<string, unknown> = { t: 'query.list', queries, sources, total };
    if (!this.sources.size) message.error = 'No query library is tracked: call rentgen.trackQueryClient(queryClient), trackRTKQuery, trackApolloClient, trackSWR, trackUrql, trackRelay or trackQueries';
    const text = JSON.stringify(message);
    if (!force && text === this.lastSent) return;
    this.lastSent = text;
    this.connection.emit({ ...message, ts: Date.now() });
  }

  private resolve(hash: string): { source: Source; id: string } {
    let plain: Source | null = null;
    let match: { source: Source; id: string } | null = null;
    this.sources.forEach((source) => {
      const prefix = source.name + ':';
      if (hashOf(source, '') === '') plain = source;
      else if (hash.indexOf(prefix) === 0 && (!match || prefix.length > match.source.name.length + 1)) match = { source, id: hash.slice(prefix.length) };
    });
    if (match) return match;
    if (plain) return { source: plain, id: hash };
    throw new Error(this.sources.size ? 'Query not found: ' + hash : 'No query library is tracked');
  }

  async act(action: string, hash: string, only = ''): Promise<void> {
    const name = 'query.' + action;
    try {
      if (action === 'invalidateAll') {
        if (!this.sources.size) throw new Error('No query library is tracked');
        const targets = Array.from(this.sources.values()).filter((source) => !only || source.name === only);
        await Promise.all(targets.map((source) => source.adapter.invalidateAll && source.adapter.invalidateAll()));
        this.connection.result(name, true, only || 'all');
      } else {
        const { source, id } = this.resolve(hash);
        const run = source.adapter.actions && source.adapter.actions[action as QueryAction];
        if (!run) throw new Error(source.name + ' does not support ' + action);
        await run(id);
        this.connection.result(name, true, hash);
      }
    } catch (e) {
      this.connection.result(name, false, formatArg(e));
    }
    this.schedule();
  }
}
