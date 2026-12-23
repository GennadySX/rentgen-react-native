import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { FakeXHR, backend, request, route } from './fake-xhr.mjs';
import { startDebugger, tick } from './debugger.mjs';

globalThis.XMLHttpRequest = FakeXHR;

const { default: rentgen } = await import('../src/index.ts');

let dbg;

before(async () => {
  dbg = await startDebugger();
  rentgen.connect({ name: 'TestApp', host: '127.0.0.1', port: dbg.port, force: true, console: true });
  await dbg.next((m) => m.t === 'hello');
});

after(async () => {
  await dbg.close();
  setTimeout(() => process.exit(0), 50).unref();
});

const rules = (list) => {
  dbg.send({ t: 'rules', list });
  return tick();
};

test('hello names the app and client version', () => {
  const hello = dbg.inbox.find((m) => m.t === 'hello');
  assert.equal(hello.app, 'TestApp');
  assert.match(hello.client, /^\d+\.\d+\.\d+$/);
});

test('built-in commands are announced', async () => {
  const commands = await dbg.next((m) => m.t === 'commands');
  const names = commands.list.map((c) => c.name);
  assert.ok(names.includes('rentgen.reload'));
  assert.ok(names.includes('rentgen.openURL'));
});

test('console output is forwarded with its level', async () => {
  const from = dbg.mark();
  console.warn('disk almost full', { free: 3 });
  const log = await dbg.next((m) => m.t === 'log', from);
  assert.equal(log.level, 'warn');
  assert.match(log.msg, /disk almost full/);
  assert.match(log.msg, /free/);
});

test('rentgen.log does not touch the console', async () => {
  const from = dbg.mark();
  rentgen.log('quiet', 42);
  const log = await dbg.next((m) => m.t === 'log', from);
  assert.match(log.msg, /quiet 42/);
});

test('plain requests are captured with bodies and headers', async () => {
  route('POST', 'https://api.test/users', 201, '{"id":7}');
  const from = dbg.mark();
  const res = await request('POST', 'https://api.test/users', '{"name":"Ann"}', { 'X-Trace': 'abc' });
  assert.equal(res.status, 201);
  assert.equal(res.text, '{"id":7}');
  const start = await dbg.next((m) => m.t === 'net.start' && m.url === 'https://api.test/users', from);
  assert.equal(start.method, 'POST');
  assert.equal(start.body, '{"name":"Ann"}');
  assert.equal(start.headers['X-Trace'], 'abc');
  const end = await dbg.next((m) => m.t === 'net.end' && m.id === start.id, from);
  assert.equal(end.status, 201);
  assert.equal(end.body, '{"id":7}');
  assert.equal(end.headers['Content-Type'], 'application/json');
  assert.equal(end.error, '');
});

test('network failures are reported', async () => {
  const from = dbg.mark();
  const res = await request('GET', 'https://api.test/missing');
  assert.equal(res.failed, 'error');
  const end = await dbg.next((m) => m.t === 'net.end' && m.status === 0, from);
  assert.equal(end.error, 'Network request failed');
});

test('a mock rule answers without touching the network', async () => {
  await rules([{ id: 'm1', enabled: true, method: 'GET', url: '/v1/me', action: 'mock', status: 418, headers: { 'Content-Type': 'application/json', 'X-Mock': '1' }, body: '{"mock":true}' }]);
  const calls = backend.calls.length;
  const from = dbg.mark();
  const res = await request('GET', 'https://api.test/v1/me');
  assert.equal(res.status, 418);
  assert.equal(res.text, '{"mock":true}');
  assert.equal(res.header('x-mock'), '1');
  assert.equal(backend.calls.length, calls);
  const start = await dbg.next((m) => m.t === 'net.start' && m.url === 'https://api.test/v1/me', from);
  assert.equal(start.action, 'mock');
  assert.equal(start.rule, 'm1');
  await rules([]);
});

test('disabled rules and other methods are ignored', async () => {
  route('GET', 'https://api.test/v1/me', 200, '{"real":true}');
  await rules([
    { id: 'off', enabled: false, url: '/v1/me', action: 'mock', status: 500, body: 'no' },
    { id: 'post', enabled: true, method: 'POST', url: '/v1/me', action: 'mock', status: 500, body: 'no' },
  ]);
  const res = await request('GET', 'https://api.test/v1/me');
  assert.equal(res.status, 200);
  assert.equal(res.text, '{"real":true}');
  await rules([]);
});

test('wildcards and regular expressions match urls', async () => {
  await rules([
    { id: 'w', enabled: true, url: 'api.test/items/*/details', action: 'mock', status: 200, body: 'wild' },
    { id: 'r', enabled: true, url: '/\\/orders\\/\\d+$/', action: 'mock', status: 200, body: 'regex' },
  ]);
  assert.equal((await request('GET', 'https://api.test/items/9/details')).text, 'wild');
  assert.equal((await request('GET', 'https://api.test/orders/15')).text, 'regex');
  await rules([]);
});

test('the first matching rule wins', async () => {
  await rules([
    { id: 'a', enabled: true, url: '/first', action: 'mock', status: 200, body: 'A' },
    { id: 'b', enabled: true, url: '/first', action: 'mock', status: 200, body: 'B' },
  ]);
  assert.equal((await request('GET', 'https://api.test/first')).text, 'A');
  await rules([]);
});

test('a fail rule makes the request fail', async () => {
  await rules([{ id: 'f', enabled: true, url: '/flaky', action: 'fail', error: 'Offline mode' }]);
  const from = dbg.mark();
  const res = await request('GET', 'https://api.test/flaky');
  assert.equal(res.failed, 'error');
  assert.equal(res.status, 0);
  const end = await dbg.next((m) => m.t === 'net.end' && m.error === 'Offline mode', from);
  assert.equal(end.status, 0);
  await rules([]);
});

test('a delay rule holds the request', async () => {
  route('GET', 'https://api.test/slow', 200, 'ok');
  await rules([{ id: 'd', enabled: true, url: '/slow', action: 'delay', delayMs: 150 }]);
  const t0 = Date.now();
  const res = await request('GET', 'https://api.test/slow');
  assert.equal(res.text, 'ok');
  assert.ok(Date.now() - t0 >= 140, `took ${Date.now() - t0} ms`);
  await rules([]);
});

test('a request breakpoint can rewrite the request', async () => {
  route('POST', 'https://api.test/edited', 200, 'edited ok');
  await rules([{ id: 'bp', enabled: true, url: '/original', action: 'breakpoint', onRequest: true, onResponse: false }]);
  const from = dbg.mark();
  const pending = request('POST', 'https://api.test/original', '{"a":1}');
  const hit = await dbg.next((m) => m.t === 'bp.hit', from);
  assert.equal(hit.phase, 'request');
  assert.equal(hit.request.body, '{"a":1}');
  dbg.send({ t: 'bp.resume', id: hit.id, phase: 'request', request: { method: 'POST', url: 'https://api.test/edited', headers: {}, body: '{"a":2}' } });
  const res = await pending;
  assert.equal(res.text, 'edited ok');
  assert.equal(backend.calls.at(-1).url, 'https://api.test/edited');
  assert.equal(backend.calls.at(-1).body, '{"a":2}');
  const update = await dbg.next((m) => m.t === 'net.update' && m.id === hit.id, from);
  assert.equal(update.url, 'https://api.test/edited');
  await rules([]);
});

test('conditions slow requests down and lose them', async () => {
  route('GET', 'https://api.test/slow', 200, 'x'.repeat(40));
  route('POST', 'https://api.test/upload', 200, 'ok');
  await rules([
    { id: 'down', enabled: true, url: '/slow', action: 'delay', downKbps: 1 },
    { id: 'up', enabled: true, url: '/upload', action: 'delay', upKbps: 8 },
    { id: 'lost', enabled: true, url: '/lost', action: 'delay', loss: 100 },
  ]);
  let started = Date.now();
  assert.equal((await request('GET', 'https://api.test/slow')).status, 200);
  assert.ok(Date.now() - started >= 310);
  started = Date.now();
  await request('POST', 'https://api.test/upload', 'x'.repeat(300));
  assert.ok(Date.now() - started >= 290);
  const calls = backend.calls.length;
  assert.equal((await request('GET', 'https://api.test/lost')).status, 0);
  assert.equal(backend.calls.length, calls);
  await rules([]);
});

test('a response breakpoint can rewrite the response', async () => {
  route('GET', 'https://api.test/profile', 200, '{"name":"Real"}');
  await rules([{ id: 'bp2', enabled: true, url: '/profile', action: 'breakpoint', onRequest: false, onResponse: true }]);
  const from = dbg.mark();
  const pending = request('GET', 'https://api.test/profile');
  const hit = await dbg.next((m) => m.t === 'bp.hit', from);
  assert.equal(hit.phase, 'response');
  assert.equal(hit.response.body, '{"name":"Real"}');
  dbg.send({ t: 'bp.resume', id: hit.id, phase: 'response', response: { status: 202, headers: { 'Content-Type': 'application/json' }, body: '{"name":"Edited"}' } });
  const res = await pending;
  assert.equal(res.status, 202);
  assert.equal(res.text, '{"name":"Edited"}');
  await rules([]);
});

test('aborting at a breakpoint fails the request', async () => {
  await rules([{ id: 'bp3', enabled: true, url: '/stop', action: 'breakpoint', onRequest: true }]);
  const from = dbg.mark();
  const pending = request('GET', 'https://api.test/stop');
  const hit = await dbg.next((m) => m.t === 'bp.hit', from);
  dbg.send({ t: 'bp.resume', id: hit.id, phase: 'request', abort: true });
  const res = await pending;
  assert.equal(res.status, 0);
  await rules([]);
});

test('custom commands run with arguments and report results', async () => {
  let got = null;
  rentgen.command('greet', 'Greet', (arg) => { got = arg; });
  rentgen.command('boom', 'Boom', () => { throw new Error('kaput'); });
  const from = dbg.mark();
  dbg.send({ t: 'run', name: 'greet', arg: 'Ann' });
  const ok = await dbg.next((m) => m.t === 'result' && /greet|Greet/.test(m.name), from);
  assert.equal(ok.ok, true);
  assert.equal(got, 'Ann');
  dbg.send({ t: 'run', name: 'boom' });
  const bad = await dbg.next((m) => m.t === 'result' && m.ok === false, from);
  assert.match(bad.msg, /kaput/);
});

test('redux state, actions and dispatch', async () => {
  let state = { count: 0, user: { name: 'Ann' } };
  const listeners = new Set();
  const store = {
    getState: () => state,
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    dispatch: (action) => {
      if (action.type === 'inc') state = { ...state, count: state.count + 1 };
      listeners.forEach((fn) => fn());
      return action;
    },
  };
  const from = dbg.mark();
  rentgen.trackRedux(store, 'main');
  const snapshot = await dbg.next((m) => m.t === 'state' && m.name === 'main', from);
  assert.deepEqual(snapshot.value, state);
  dbg.send({ t: 'dispatch', name: 'main', action: { type: 'inc' } });
  const result = await dbg.next((m) => m.t === 'result' && /dispatch/.test(m.name), from);
  assert.equal(result.ok, true);
  assert.equal(state.count, 1);
  const action = await dbg.next((m) => m.t === 'redux.action' && m.name === 'main', from);
  assert.equal(action.action.type, 'inc');
  assert.ok(action.diff.some((op) => op.p.join('.') === 'count' && op.v === 1));
});

test('storage is shown and editable', async () => {
  const data = { token: 'abc', lang: 'en' };
  rentgen.trackStorage('prefs', {
    all: async () => ({ ...data }),
    set: async (k, v) => { data[k] = v; },
    remove: async (k) => { delete data[k]; },
  });
  const from = dbg.mark();
  dbg.send({ t: 'storage.refresh' });
  const first = await dbg.next((m) => m.t === 'storage' && m.name === 'prefs', from);
  assert.deepEqual(first.items, { token: 'abc', lang: 'en' });
  const mark = dbg.mark();
  dbg.send({ t: 'storage.set', name: 'prefs', key: 'lang', value: 'ru' });
  const after = await dbg.next((m) => m.t === 'storage' && m.name === 'prefs' && m.items.lang === 'ru', mark);
  assert.equal(after.items.token, 'abc');
  dbg.send({ t: 'storage.remove', name: 'prefs', key: 'token' });
  await dbg.next((m) => m.t === 'storage' && m.name === 'prefs' && !('token' in m.items), mark);
  assert.equal(data.token, undefined);
});

test('plugins send events, data and run actions', async () => {
  const from = dbg.mark();
  let flushed = 0;
  const plugin = rentgen.plugin({ id: 'analytics', title: 'Analytics', icon: 'chart.bar', columns: ['event'] });
  plugin.action('flush', 'Flush', () => { flushed++; });
  plugin.event({ event: 'open', screen: 'Home' });
  plugin.set({ user: 7 });
  const info = await dbg.next((m) => m.t === 'plugin' && m.id === 'analytics', from);
  assert.deepEqual(info.columns, ['event']);
  const event = await dbg.next((m) => m.t === 'plugin.event' && m.id === 'analytics', from);
  assert.deepEqual(event.row, { event: 'open', screen: 'Home' });
  const data = await dbg.next((m) => m.t === 'plugin.data' && m.id === 'analytics', from);
  assert.deepEqual(data.value, { user: 7 });
  dbg.send({ t: 'plugin.run', id: 'analytics', name: 'flush' });
  await tick(50);
  assert.equal(flushed, 1);
});
