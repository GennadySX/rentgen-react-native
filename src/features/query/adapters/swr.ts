import type { QueryAdapter, QueryEntry } from '../types';
import { patchMethod } from '../utils';

const INTERNAL = /^\$(req|ctx|len|swr)\$/;

export function swrAdapter(config: any): QueryAdapter {
  const cache = config && config.cache;
  const mutate = config && config.mutate;
  if (!cache || typeof cache.keys !== 'function' || typeof mutate !== 'function') {
    throw new Error('trackSWR expects { cache, mutate }: pass SWRConfig.defaultValue or useSWRConfig()');
  }
  const times = new Map<string, { data: unknown; at: number }>();
  const keys = (): string[] => (Array.from(cache.keys()) as string[]).filter((key) => !INTERNAL.test(key));
  const updatedAt = (key: string, data: unknown): number => {
    if (data === undefined) return 0;
    const before = times.get(key);
    if (before && before.data === data) return before.at;
    const at = Date.now();
    times.set(key, { data, at });
    return at;
  };
  const describe = (key: string): QueryEntry => {
    const state = cache.get(key) || {};
    const original = state._k === undefined ? key : state._k;
    return {
      id: key,
      type: key.indexOf('$sub$') === 0 ? 'subscription' : 'query',
      key: original,
      title: typeof original === 'string' ? original : key,
      status: state.error !== undefined ? 'error' : state.data !== undefined ? 'success' : 'pending',
      fetchStatus: state.isValidating || state.isLoading ? 'fetching' : 'idle',
      updatedAt: updatedAt(key, state.data),
      error: state.error,
      data: state.data,
    };
  };
  const reset = (key: string) => mutate(key, undefined, { revalidate: false });
  return {
    kind: 'swr',
    list: () => keys().map(describe),
    subscribe: (changed) => {
      const after = (original: (...args: any[]) => any) =>
        function (this: any, ...args: any[]) {
          const result = original.apply(this, args);
          changed();
          return result;
        };
      const restore = [patchMethod(cache, 'set', after), patchMethod(cache, 'delete', after)];
      return () => restore.forEach((off) => off());
    },
    actions: {
      refetch: (key) => mutate(key),
      reset: (key) => mutate(key, undefined, { revalidate: true }),
      remove: async (key) => {
        await reset(key);
        times.delete(key);
        cache.delete(key);
      },
    },
    invalidateAll: () => Promise.all(keys().map((key) => mutate(key))),
  };
}
