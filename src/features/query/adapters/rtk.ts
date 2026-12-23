import type { QueryAdapter, QueryEntry } from '../types';
import { operationTitle } from '../utils';

const NO_ID = '__internal_without_id';

type Tag = { type: string; id?: string | number };

function title(item: any): string {
  const args = item.originalArgs;
  if (args === undefined || args === null) return String(item.endpointName);
  return operationTitle(String(item.endpointName), typeof args === 'object' ? args : { arg: args });
}

function status(item: any): string {
  if (item.status === 'rejected') return 'error';
  if (item.status === 'fulfilled' || item.data !== undefined) return 'success';
  return 'pending';
}

function describe(id: string, item: any, type: 'query' | 'mutation'): QueryEntry {
  return {
    id,
    type,
    key: { endpoint: item.endpointName, args: item.originalArgs },
    title: title(item),
    status: status(item),
    fetchStatus: item.status === 'pending' ? 'fetching' : 'idle',
    updatedAt: item.fulfilledTimeStamp || item.startedTimeStamp || 0,
    error: item.status === 'rejected' ? item.error : undefined,
    data: item.data,
  };
}

export function rtkQueryAdapter(store: any, api: any): QueryAdapter {
  const slice = (): any => {
    const state = store.getState()[api.reducerPath];
    if (!state) throw new Error('The store has no "' + api.reducerPath + '" reducer. Add [api.reducerPath]: api.reducer');
    return state;
  };
  const tagsOf = (state: any, id: string): Tag[] => {
    const provided = state.provided || {};
    if (provided.keys && provided.tags) return provided.keys[id] || [];
    const tags: Tag[] = [];
    for (const type of Object.keys(provided)) {
      for (const tagId of Object.keys(provided[type] || {})) {
        if ((provided[type][tagId] || []).indexOf(id) >= 0) tags.push(tagId === NO_ID ? { type } : { type, id: tagId });
      }
    }
    return tags;
  };
  const find = (id: string): any => {
    const item = slice().queries[id];
    if (!item) throw new Error('Query not found: ' + id);
    return item;
  };
  const refetch = (id: string) => {
    const item = find(id);
    const endpoint = api.endpoints[item.endpointName];
    if (!endpoint) throw new Error('Unknown endpoint ' + item.endpointName);
    return store.dispatch(endpoint.initiate(item.originalArgs, { subscribe: false, forceRefetch: true }));
  };
  const observers = (state: any, id: string): number => Object.keys((state.subscriptions && state.subscriptions[id]) || {}).length;
  return {
    kind: 'rtk',
    list: () => {
      const state = slice();
      const entries: QueryEntry[] = [];
      for (const id of Object.keys(state.queries || {})) {
        const item = state.queries[id];
        if (!item || item.status === 'uninitialized') continue;
        const tagged = tagsOf(state, id).length > 0;
        entries.push({
          ...describe(id, item, 'query'),
          observers: observers(state, id),
          actions: tagged ? ['refetch', 'invalidate', 'remove'] : ['refetch', 'remove'],
        });
      }
      for (const id of Object.keys(state.mutations || {})) {
        const item = state.mutations[id];
        if (item && item.status !== 'uninitialized') entries.push({ ...describe(id, item, 'mutation'), actions: [] });
      }
      return entries;
    },
    subscribe: (changed) => {
      let last = store.getState()[api.reducerPath];
      return store.subscribe(() => {
        const next = store.getState()[api.reducerPath];
        if (next === last) return;
        last = next;
        changed();
      });
    },
    actions: {
      refetch,
      invalidate: (id) => {
        const tags = tagsOf(slice(), id);
        if (!tags.length) throw new Error('This query provides no tags, use refetch');
        return store.dispatch(api.util.invalidateTags(tags));
      },
      remove: (id) => {
        find(id);
        return store.dispatch(api.internalActions.removeQueryResult({ queryCacheKey: id }));
      },
    },
    invalidateAll: () => {
      const state = slice();
      const tags: Record<string, Tag> = {};
      const untagged: string[] = [];
      for (const id of Object.keys(state.queries || {})) {
        const own = tagsOf(state, id);
        for (const tag of own) tags[tag.type] = { type: tag.type };
        if (!own.length && observers(state, id) > 0) untagged.push(id);
      }
      const list = Object.keys(tags).map((type) => tags[type]);
      if (list.length) store.dispatch(api.util.invalidateTags(list));
      return Promise.all(untagged.map(refetch));
    },
  };
}
