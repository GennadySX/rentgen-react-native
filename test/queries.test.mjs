import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { startDebugger } from './debugger.mjs';

globalThis.require = (name) => {
  throw new Error('no ' + name);
};

const { default: rentgen } = await import('../src/index.ts');

let dbg;

before(async () => {
  dbg = await startDebugger();
  rentgen.connect({ name: 'Queries', host: '127.0.0.1', port: dbg.port, force: true, console: false, network: false, layout: false, testing: false });
  await dbg.next((m) => m.t === 'hello');
});

after(async () => {
  await dbg.close();
  setTimeout(() => process.exit(0), 50).unref();
});

const list = (from, check) => dbg.next((m) => m.t === 'query.list' && check(m), from);
const act = async (action, hash, source) => {
  const from = dbg.mark();
  dbg.send({ t: 'query.action', action, hash, source });
  return dbg.next((m) => m.t === 'result' && m.name === 'query.' + action, from);
};
const by = (m, test) => m.queries.find(test);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

test('TanStack Query keeps plain hashes', async (t) => {
  const { QueryClient, QueryObserver } = await import('@tanstack/query-core');
  const client = new QueryClient();
  let calls = 0;
  const observer = new QueryObserver(client, { queryKey: ['todos', 1], queryFn: async () => ({ calls: ++calls }) });
  const stop = observer.subscribe(() => {});
  const from = dbg.mark();
  const off = rentgen.trackQueryClient(client);
  t.after(off);
  const m = await list(from, (x) => x.queries.some((q) => q.status === 'success'));
  const q = m.queries[0];
  assert.deepEqual([q.hash, q.source, q.kind, q.type, q.observers], ['["todos",1]', 'TanStack Query', 'tanstack', 'query', 1]);
  assert.deepEqual(q.actions, ['invalidate', 'refetch', 'reset', 'remove']);
  assert.equal((await act('refetch', q.hash)).ok, true);
  assert.equal(calls, 2);
  stop();
  off();
  client.clear();
});

test('RTK Query: queries, mutations, tags and actions', async (t) => {
  const { configureStore } = await import('@reduxjs/toolkit');
  const { createApi } = await import('@reduxjs/toolkit/query');
  let calls = 0;
  const api = createApi({
    reducerPath: 'shop',
    baseQuery: async (arg) => (arg === 'bad' ? { error: { status: 500 } } : { data: { arg, calls: ++calls } }),
    tagTypes: ['Post'],
    endpoints: (b) => ({
      getPost: b.query({ query: (id) => 'post/' + id, providesTags: (r, e, id) => [{ type: 'Post', id }] }),
      getBad: b.query({ query: () => 'bad' }),
      addPost: b.mutation({ query: (body) => 'add/' + body.title }),
    }),
  });
  const store = configureStore({ reducer: { [api.reducerPath]: api.reducer }, middleware: (d) => d().concat(api.middleware) });
  const from = dbg.mark();
  const off = rentgen.trackRTKQuery(store, api);
  t.after(off);
  const sub = store.dispatch(api.endpoints.getPost.initiate(5));
  await sub;
  await store.dispatch(api.endpoints.getBad.initiate());
  await store.dispatch(api.endpoints.addPost.initiate({ title: 'Hi' }));
  const m = await list(from, (x) => x.queries.length === 3 && x.queries.every((q) => q.fetchStatus === 'idle') && x.queries.some((q) => q.observers));
  const post = by(m, (q) => q.key.endpoint === 'getPost');
  assert.equal(post.hash, 'RTK Query (shop):getPost(5)');
  assert.deepEqual([post.source, post.kind, post.status, post.observers], ['RTK Query (shop)', 'rtk', 'success', 1]);
  assert.deepEqual(post.actions, ['invalidate', 'refetch', 'remove']);
  assert.equal(post.data.arg, 'post/5');
  const bad = by(m, (q) => q.key.endpoint === 'getBad');
  assert.equal(bad.status, 'error');
  assert.match(bad.error, /500/);
  assert.deepEqual(bad.actions, ['refetch', 'remove']);
  assert.equal(by(m, (q) => q.type === 'mutation').key.endpoint, 'addPost');
  const before = calls;
  assert.equal((await act('refetch', post.hash)).ok, true);
  assert.equal(calls, before + 1);
  assert.equal((await act('invalidate', post.hash)).ok, true);
  await pause(50);
  assert.equal(calls, before + 2);
  assert.equal((await act('invalidateAll', '', 'RTK Query (shop)')).ok, true);
  await pause(50);
  assert.equal(calls, before + 3);
  assert.equal((await act('remove', post.hash)).ok, true);
  assert.equal(store.getState().shop.queries['getPost(5)'], undefined);
  off();
});

test('Apollo Client: queries, mutations and the normalized cache', async (t) => {
  const { ApolloClient, ApolloLink, InMemoryCache, Observable, gql } = await import('@apollo/client');
  let calls = 0;
  const link = new ApolloLink((operation) => new Observable((o) => {
    setTimeout(() => {
      if (operation.operationName === 'Rename') o.next({ data: { rename: { __typename: 'User', id: '1', name: operation.variables.name } } });
      else if (operation.operationName === 'Bad') return o.error(new Error('offline'));
      else o.next({ data: { user: { __typename: 'User', id: '1', name: 'Ann ' + ++calls } } });
      o.complete();
    }, 5);
  }));
  const client = new ApolloClient({ link, cache: new InMemoryCache() });
  const from = dbg.mark();
  const off = rentgen.trackApolloClient(client);
  t.after(off);
  const sub = client.watchQuery({ query: gql`query GetUser($id: ID!) { user(id: $id) { id name } }`, variables: { id: '1' } }).subscribe(() => {});
  const m = await list(from, (x) => x.queries.some((q) => q.type === 'query' && q.status === 'success' && q.fetchStatus === 'idle'));
  const user = by(m, (q) => q.type === 'query');
  assert.equal(user.title, 'GetUser {"id":"1"}');
  assert.equal(user.data.user.name, 'Ann 1');
  assert.deepEqual(user.actions, ['refetch']);
  const entity = by(m, (q) => q.type === 'cache' && q.title === 'User:1');
  assert.equal(entity.data.name, 'Ann 1');
  const again = dbg.mark();
  assert.equal((await act('refetch', user.hash)).ok, true);
  await list(again, (x) => by(x, (q) => q.type === 'query').data?.user.name === 'Ann 2');
  const mutating = dbg.mark();
  await client.mutate({ mutation: gql`mutation Rename($name: String!) { rename(name: $name) { id name } }`, variables: { name: 'Bob' } });
  const done = await list(mutating, (x) => x.queries.some((q) => q.type === 'mutation' && q.status === 'success'));
  assert.deepEqual(by(done, (q) => q.type === 'mutation').data, { rename: { __typename: 'User', id: '1', name: 'Bob' } });
  assert.equal(by(done, (q) => q.type === 'query').data.user.name, 'Bob');
  await assert.rejects(client.mutate({ mutation: gql`mutation Bad { bad }` }), /offline/);
  await list(mutating, (x) => x.queries.some((q) => q.type === 'mutation' && q.status === 'error' && /offline/.test(q.error)));
  sub.unsubscribe();
  assert.equal((await act('remove', entity.hash)).ok, true);
  assert.equal(client.cache.extract()['User:1'], undefined);
  off();
  assert.equal(Object.hasOwn(client.cache, 'broadcastWatches'), false);
});

test('SWR: keys, data, errors and revalidation', async (t) => {
  const { SWRConfig, default: useSWR } = await import('swr');
  const { renderToString } = await import('react-dom/server');
  const { cache, mutate } = SWRConfig.defaultValue;
  assert.equal(typeof renderToString(createElement(SWRConfig, null, createElement(() => createElement('i', null, String(useSWR('/x', null).data))))), 'string');
  const from = dbg.mark();
  const off = rentgen.trackSWR(SWRConfig.defaultValue);
  t.after(off);
  await mutate('/api/user', { name: 'Ann' });
  await mutate(['/api/post', 7], { id: 7 });
  await mutate('/api/bad', Promise.reject(new Error('boom'))).catch(() => {});
  const m = await list(from, (x) => x.queries.length >= 2 && x.queries.some((q) => q.title === '/api/user'));
  const user = by(m, (q) => q.title === '/api/user');
  assert.deepEqual([user.hash, user.kind, user.status, user.data], ['SWR:/api/user', 'swr', 'success', { name: 'Ann' }]);
  assert.equal('observers' in user, false);
  assert.ok(user.updatedAt > 0);
  assert.equal((await act('refetch', user.hash)).ok, true);
  assert.equal((await act('remove', user.hash)).ok, true);
  assert.equal(cache.get('/api/user'), undefined);
  assert.throws(() => rentgen.trackSWR({}), /SWRConfig.defaultValue/);
  off();
  assert.equal(Object.hasOwn(cache, 'set'), false);
});

test('urql: operations, results and refetch', async (t) => {
  const { Client, cacheExchange, fetchExchange, gql } = await import('@urql/core');
  let calls = 0;
  const client = new Client({
    url: 'http://localhost/graphql',
    exchanges: [cacheExchange, fetchExchange],
    preferGetMethod: false,
    fetch: async (url, init) => {
      const { operationName } = JSON.parse(init.body);
      const body = operationName === 'Bad' ? { errors: [{ message: 'nope' }] } : { data: { items: [{ __typename: 'Item', id: ++calls }] } };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });
  const from = dbg.mark();
  const off = rentgen.trackUrql(client);
  t.after(off);
  const values = [];
  const sub = client.query(gql`query Items($n: Int) { items(n: $n) { id } }`, { n: 2 }).subscribe((r) => values.push(r.data.items[0].id));
  const bad = await client.mutation(gql`mutation Bad { bad }`, {}).toPromise();
  assert.match(bad.error.message, /nope/);
  const m = await list(from, (x) => x.queries.length === 2 && x.queries.every((q) => q.fetchStatus === 'idle'));
  const items = by(m, (q) => q.type === 'query');
  assert.deepEqual([items.title, items.status, items.observers, items.actions], ['Items {"n":2}', 'success', 1, ['refetch']]);
  assert.deepEqual(items.data.items, [{ __typename: 'Item', id: 1 }]);
  const failed = by(m, (q) => q.type === 'mutation');
  assert.equal(failed.status, 'error');
  assert.match(failed.error, /nope/);
  assert.equal((await act('refetch', items.hash)).ok, true);
  assert.equal(calls, 2);
  assert.equal(values.at(-1), 2);
  assert.equal((await act('invalidateAll', '', 'urql')).ok, true);
  assert.equal(calls, 3);
  const end = dbg.mark();
  sub.unsubscribe();
  await list(end, (x) => by(x, (q) => q.type === 'query').observers === 0);
  const awaited = await client.query(gql`query Items($n: Int) { items(n: $n) { id } }`, { n: 2 });
  assert.equal(awaited.data.items[0].id, 3);
  off();
});

test('Relay: executions, records and invalidation', async (t) => {
  const relay = (await import('relay-runtime')).default;
  const { Environment, Network, RecordSource, Store, createOperationDescriptor, fetchQuery, commitMutation } = relay;
  const field = (name) => ({ alias: null, args: null, kind: 'ScalarField', name, storageKey: null });
  const request = (name, kind, root) => {
    const selections = [{ alias: null, args: null, concreteType: 'User', kind: 'LinkedField', name: root, plural: false, selections: [field('id'), field('name'), field('__typename')], storageKey: null }];
    return {
      kind: 'Request',
      fragment: { argumentDefinitions: [], kind: 'Fragment', metadata: null, name, selections, type: kind === 'mutation' ? 'Mutation' : 'Query', abstractKey: null },
      operation: { argumentDefinitions: [], kind: 'Operation', name, selections },
      params: { cacheID: name, id: null, metadata: {}, name, operationKind: kind, text: kind + ' ' + name },
    };
  };
  const Me = request('MeQuery', 'query', 'me');
  const Rename = request('RenameMutation', 'mutation', 'rename');
  let calls = 0;
  const network = Network.create(async (params) => ({
    data: { [params.name === 'MeQuery' ? 'me' : 'rename']: { __typename: 'User', id: 'u1', name: params.name === 'MeQuery' ? 'Ann ' + ++calls : 'Bob' } },
  }));
  const environment = new Environment({ network, store: new Store(new RecordSource()) });
  const from = dbg.mark();
  const off = rentgen.trackRelay(environment);
  t.after(off);
  const keep = environment.retain(createOperationDescriptor(Me, {}));
  await fetchQuery(environment, Me, {}).toPromise();
  const m = await list(from, (x) => x.queries.some((q) => q.type === 'query' && q.fetchStatus === 'idle' && q.status === 'success') && x.queries.some((q) => q.type === 'cache'));
  const me = by(m, (q) => q.type === 'query');
  assert.deepEqual([me.title, me.stale, me.data.me.name], ['MeQuery', false, 'Ann 1']);
  const record = by(m, (q) => q.title === 'User u1');
  assert.equal(record.data.name, 'Ann 1');
  assert.equal((await act('refetch', me.hash)).ok, true);
  assert.equal(calls, 2);
  const mutating = dbg.mark();
  await new Promise((resolve, reject) => commitMutation(environment, { mutation: Rename, variables: {}, onCompleted: resolve, onError: reject }));
  const done = await list(mutating, (x) => x.queries.some((q) => q.type === 'mutation' && q.fetchStatus === 'idle' && q.status === 'success'));
  assert.equal(by(done, (q) => q.type === 'mutation').data.rename.name, 'Bob');
  const stale = dbg.mark();
  assert.equal((await act('invalidateAll', '', 'Relay')).ok, true);
  await list(stale, (x) => by(x, (q) => q.type === 'query').stale === true);
  assert.equal((await act('remove', record.hash)).ok, true);
  keep.dispose();
  off();
});

test('custom adapter: several sources, errors and unsupported actions', async (t) => {
  const removed = [];
  const from = dbg.mark();
  let changed;
  const items = [{ id: 'user:1', data: { name: 'Ann' }, updatedAt: 10, observers: 0 }];
  const off = rentgen.trackQueries('Repository', {
    list: () => items,
    subscribe: (fn) => {
      changed = fn;
    },
    actions: { remove: (id) => removed.push(id) },
  });
  const offBroken = rentgen.trackQueries('Broken', { list: () => { throw new Error('no cache yet'); } });
  const m = await list(from, (x) => x.sources?.length === 2);
  assert.deepEqual(m.sources.map((s) => [s.name, s.kind, s.total, s.error, s.invalidateAll]), [['Repository', 'custom', 1, '', false], ['Broken', 'custom', 0, 'no cache yet', false]]);
  assert.deepEqual([m.queries[0].hash, m.queries[0].key, m.queries[0].actions], ['Repository:user:1', 'user:1', ['remove']]);
  assert.equal((await act('remove', 'Repository:user:1')).ok, true);
  assert.deepEqual(removed, ['user:1']);
  const bad = await act('refetch', 'Repository:user:1');
  assert.equal(bad.ok, false);
  assert.match(bad.msg, /does not support refetch/);
  const more = dbg.mark();
  items.push({ id: 'user:2' });
  changed();
  assert.equal((await list(more, (x) => x.queries.length === 2)).total, 2);
  off();
  offBroken();
  const empty = dbg.mark();
  dbg.send({ t: 'query.refresh' });
  assert.match((await list(empty, (x) => !x.queries.length)).error, /No query library is tracked/);
});
