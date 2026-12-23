import { OperationLog } from '../log';
import type { QueryAdapter, QueryEntry } from '../types';
import { MAX_CACHE_ENTRIES, MAX_OPERATIONS, operationTitle, patchMethod } from '../utils';

const CACHE = 'cache/';

function payload(response: any): { data?: unknown; error?: unknown } {
  const parts = Array.isArray(response) ? response : [response];
  const first = parts.find((part) => part && part.data !== undefined) || parts[0] || {};
  const failed = parts.find((part) => part && part.errors && part.errors.length);
  return { data: first.data, error: failed ? failed.errors[0].message || failed.errors[0] : undefined };
}

export function relayAdapter(environment: any): QueryAdapter {
  let notify: () => void = () => {};
  const log = new OperationLog(MAX_OPERATIONS, () => notify());
  const operations = new Map<string, any>();

  const observe = (observable: any, operation: any, type: 'query' | 'mutation' | 'subscription'): any => {
    const params = operation.request.node.params;
    const variables = operation.request.variables;
    const id = type === 'query' ? params.name + '/' + operation.request.identifier : log.nextId(params.name);
    return observable.do({
      start: () => {
        if (type === 'query') operations.set(id, operation);
        log.put(id, {
          type,
          key: { operation: params.name, variables },
          title: operationTitle(params.name, variables),
          fetchStatus: 'fetching',
          actions: type === 'query' ? ['refetch'] : [],
        });
      },
      next: (response: any) => {
        const { data, error } = payload(response);
        const patch: Partial<QueryEntry> = { status: error ? 'error' : 'success', error, updatedAt: Date.now() };
        if (data !== undefined) patch.data = data;
        log.put(id, patch);
      },
      error: (error: unknown) => log.put(id, { status: 'error', fetchStatus: 'idle', error, updatedAt: Date.now() }),
      complete: () => log.put(id, { fetchStatus: 'idle' }),
      unsubscribe: () => log.put(id, { fetchStatus: 'idle' }),
    });
  };

  const isStale = (id: string): boolean => {
    try {
      return environment.getStore().check(operations.get(id)).status !== 'available';
    } catch (e) {
      return false;
    }
  };

  const refetch = (id: string): Promise<void> => {
    const operation = operations.get(id);
    if (!operation || !log.get(id)) throw new Error('Query not found: ' + id);
    return new Promise((resolve, reject) => {
      environment.execute({ operation }).subscribe({ complete: () => resolve(), error: reject });
    });
  };

  return {
    kind: 'relay',
    list: () => {
      for (const id of Array.from(operations.keys())) if (!log.get(id)) operations.delete(id);
      const entries = log.list().map((entry) =>
        entry.type === 'query' && entry.status === 'success' ? { ...entry, stale: isStale(entry.id) } : entry);
      const source = environment.getStore().getSource();
      const ids: string[] = source.getRecordIDs();
      for (const id of ids.slice(0, MAX_CACHE_ENTRIES)) {
        const record = source.get(id);
        if (!record) continue;
        entries.push({
          id: CACHE + id,
          type: 'cache',
          key: id,
          title: record.__typename ? record.__typename + ' ' + id : id,
          status: 'success',
          data: record,
          actions: ['invalidate', 'remove'],
        });
      }
      return { entries, total: entries.length + Math.max(0, ids.length - MAX_CACHE_ENTRIES) };
    },
    subscribe: (changed) => {
      notify = changed;
      const wrap = (type: 'query' | 'mutation' | 'subscription') => (original: (...args: any[]) => any) =>
        function (this: any, config: any) {
          return observe(original.call(this, config), config.operation, type);
        };
      const restore = [
        patchMethod(environment, 'execute', wrap('query')),
        patchMethod(environment, 'executeWithSource', wrap('query')),
        patchMethod(environment, 'executeMutation', wrap('mutation')),
        patchMethod(environment, 'executeSubscription', wrap('subscription')),
        patchMethod(environment.getStore(), 'notify', (original) => function (this: any, ...args: any[]) {
          const result = original.apply(this, args);
          changed();
          return result;
        }),
      ];
      return () => {
        notify = () => {};
        restore.forEach((off) => off());
      };
    },
    actions: {
      refetch,
      invalidate: (id) => environment.commitUpdate((store: any) => {
        const record = store.get(id.slice(CACHE.length));
        if (!record) throw new Error('Not in the store: ' + id);
        record.invalidateRecord();
      }),
      remove: (id) => environment.commitUpdate((store: any) => store.delete(id.slice(CACHE.length))),
    },
    invalidateAll: () => environment.commitUpdate((store: any) => store.invalidateStore()),
  };
}
