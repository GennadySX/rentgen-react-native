import { OperationLog } from '../log';
import type { QueryAdapter, QueryEntry } from '../types';
import { MAX_CACHE_ENTRIES, MAX_OPERATIONS, documentName, operationTitle, patchMethod } from '../utils';

const READY = 7;

export function apolloAdapter(client: any): QueryAdapter {
  let notify: () => void = () => {};
  const mutations = new OperationLog(MAX_OPERATIONS, () => notify());
  const ids = new WeakMap<object, string>();
  const seen = new WeakMap<object, { data: unknown; at: number }>();
  let counter = 0;

  const queries = (): any[] => Array.from(client.getObservableQueries('all').values());
  const idOf = (query: any): string => {
    let id = ids.get(query);
    if (!id) {
      counter += 1;
      id = documentName(query.options.query) + '#' + counter;
      ids.set(query, id);
    }
    return id;
  };
  const updatedAt = (query: any, data: unknown): number => {
    if (data === undefined || data === null) return 0;
    const before = seen.get(query);
    if (before && before.data === data) return before.at;
    const at = Date.now();
    seen.set(query, { data, at });
    return at;
  };
  const describe = (query: any): QueryEntry => {
    const result = query.getCurrentResult(false) || {};
    const error = result.error || (result.errors && result.errors[0]);
    const name = documentName(query.options.query);
    const variables = query.variables || query.options.variables;
    const empty = result.data === undefined || result.data === null;
    let observers: number | undefined;
    if (query.observers && typeof query.observers.size === 'number') observers = query.observers.size;
    else if (typeof query.hasObservers === 'function' && !query.hasObservers()) observers = 0;
    return {
      id: idOf(query),
      type: 'query',
      key: { operation: name, variables, fetchPolicy: query.options.fetchPolicy },
      title: operationTitle(name, variables),
      status: error ? 'error' : empty ? 'pending' : 'success',
      fetchStatus: result.networkStatus !== undefined && result.networkStatus < READY ? 'fetching' : 'idle',
      observers,
      stale: !!result.partial,
      updatedAt: updatedAt(query, result.data),
      error,
      data: result.data,
      actions: ['refetch'],
    };
  };

  return {
    kind: 'apollo',
    pollMs: 1000,
    list: () => {
      const entries = queries().map(describe).concat(mutations.list());
      let cache: Record<string, any> = {};
      try {
        cache = client.cache.extract() || {};
      } catch (e) {
      }
      const keys = Object.keys(cache).filter((key) => key !== '__META');
      for (const id of keys.slice(0, MAX_CACHE_ENTRIES)) {
        entries.push({
          id: 'cache/' + id,
          type: 'cache',
          key: id,
          title: id,
          status: 'success',
          data: cache[id],
          actions: ['remove'],
        });
      }
      return { entries, total: entries.length + Math.max(0, keys.length - MAX_CACHE_ENTRIES) };
    },
    subscribe: (changed) => {
      notify = changed;
      const after = (original: (...args: any[]) => any) =>
        function (this: any, ...args: any[]) {
          const result = original.apply(this, args);
          changed();
          return result;
        };
      const restore = [
        patchMethod(client.queryManager, 'broadcastQueries', after),
        patchMethod(client.cache, 'broadcastWatches', after),
        patchMethod(client, 'mutate', (original) => function (this: any, options: any) {
          const name = documentName(options && options.mutation);
          const variables = options && options.variables;
          const id = mutations.nextId(name);
          mutations.put(id, {
            type: 'mutation',
            key: { operation: name, variables },
            title: operationTitle(name, variables),
            fetchStatus: 'fetching',
            updatedAt: Date.now(),
            actions: [],
          });
          const promise = original.call(this, options);
          promise.then(
            (result: any) => {
              const error = result && (result.error || (result.errors && result.errors[0]));
              mutations.put(id, { status: error ? 'error' : 'success', fetchStatus: 'idle', error, data: result && result.data, updatedAt: Date.now() });
            },
            (error: unknown) => mutations.put(id, { status: 'error', fetchStatus: 'idle', error, updatedAt: Date.now() }),
          );
          return promise;
        }),
      ];
      return () => {
        notify = () => {};
        restore.forEach((off) => off());
      };
    },
    actions: {
      refetch: (id) => {
        const query = queries().find((q) => idOf(q) === id);
        if (!query) throw new Error('Query not found: ' + id);
        return query.refetch();
      },
      remove: (id) => {
        const evicted = client.cache.evict({ id: id.slice('cache/'.length) });
        client.cache.gc();
        if (!evicted) throw new Error('Not in the cache: ' + id);
      },
    },
    invalidateAll: () => client.refetchQueries({ include: 'active' }),
  };
}
