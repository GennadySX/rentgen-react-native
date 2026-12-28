import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocketServer } from 'ws';
import { startDebugger, tick } from './debugger.mjs';

const highlights = [];
const opened = [];
const logs = [{ ts: 1000, level: 'info', tag: 'Rentgen', msg: 'boot' }];
let crashInstalls = 0;
let crashes = [{ t: 'error', kind: 'crash', name: 'SIGSEGV', msg: 'boom', stack: '', previous: true, crash: { type: 'signal', threads: [] } }];
const captures = [];
let captured = {};
const RN = {
  NativeModules: {
    RentgenNative: {
      highlight: (x, y, w, h) => highlights.push([x, y, w, h]),
      crashInstall: () => { crashInstalls += 1; },
      crashTake: async () => { const out = JSON.stringify(crashes); crashes = []; return out; },
      captureLayout: async (options) => {
        captures.push(options);
        return captured;
      },
      nativeLogs: async (since) => logs.filter((l) => l.ts >= since),
    },
  },
  StyleSheet: { flatten: (s) => (Array.isArray(s) ? Object.assign({}, ...s) : s) },
  Dimensions: { get: () => ({ width: 390, height: 844, scale: 3 }) },
  Linking: { openURL: async (url) => opened.push(url) },
};
globalThis.require = (name) => {
  if (name === 'react-native') return RN;
  throw new Error('no ' + name);
};

const { default: rentgen } = await import('../src/index.ts');

let dbg;

before(async () => {
  dbg = await startDebugger();
  rentgen.connect({ name: 'Features', host: '127.0.0.1', port: dbg.port, force: true, console: false, network: false });
  await dbg.next((m) => m.t === 'hello');
});

after(async () => {
  await dbg.close();
  setTimeout(() => process.exit(0), 50).unref();
});

const host = (name, frame, props = {}, child = null) => ({
  tag: 5,
  type: name,
  memoizedProps: props,
  stateNode: { measureInWindow: (cb) => cb(...frame) },
  child,
  sibling: null,
});

test('layout tree has components, props, flattened styles and frames', async () => {
  const text = { tag: 6, memoizedProps: 'Hello', child: null, sibling: null };
  const label = host('RCTText', [20, 40, 100, 20], { style: [{ color: 'red' }, { fontSize: 14 }] }, text);
  const button = host('RCTView', [20, 80, 200, 44], { onPress: function press() {}, testID: 'buy' });
  label.sibling = button;
  const box = host('RCTView', [0, 0, 390, 844], { style: { flex: 1 } }, label);
  function Screen() {}
  const screen = { tag: 0, type: Screen, memoizedProps: { title: 'Home' }, child: box, sibling: null };
  globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__.onCommitFiberRoot(1, { current: { tag: 3, child: screen } });
  const from = dbg.mark();
  dbg.send({ t: 'layout.refresh' });
  const msg = await dbg.next((m) => m.t === 'layout', from);
  assert.equal(msg.error, '');
  assert.deepEqual(msg.screen, { width: 390, height: 844, scale: 3 });
  const s = msg.root.children[0];
  assert.equal(s.name, 'Screen');
  assert.deepEqual(s.props, { title: 'Home' });
  assert.deepEqual(s.frame, [0, 0, 390, 844]);
  const [lbl, btn] = s.children[0].children;
  assert.deepEqual(lbl.style, { color: 'red', fontSize: 14 });
  assert.equal(lbl.text, 'Hello');
  assert.equal(btn.props.onPress, 'ƒ press()');
  dbg.send({ t: 'layout.highlight', id: btn.id });
  await tick();
  assert.deepEqual(highlights.at(-1), [20, 80, 200, 44]);
  dbg.send({ t: 'layout.highlight', id: null });
  await tick();
  assert.deepEqual(highlights.at(-1), [0, 0, 0, 0]);
});

test('layout capture maps native views to components and resends the tree only when it changes', async () => {
  const root = (color) => {
    const title = { ...host('RCTText', [0, 0, 0, 0], { style: { color } }), stateNode: { canonical: { nativeTag: 12 } } };
    const flat = host('RCTView', [5, 6, 7, 8]);
    title.sibling = flat;
    const box = { ...host('RCTView', [0, 0, 0, 0], {}, title), stateNode: { _nativeTag: 10 } };
    return { current: { tag: 3, child: box } };
  };
  const fiber = root('red');
  const commit = () => globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__.onCommitFiberRoot(1, fiber);
  commit();
  captured = {
    screen: { width: 390, height: 844, scale: 3 },
    rect: [0, 0, 390, 844],
    image: 'aa',
    nodes: [[10, 0, 0, 390, 844, 'bb'], [12, 10, 20, 100, 30, 'cc'], [99, 1, 1, 1, 1]],
    images: { aa: 'QQ==', bb: 'Qg==', cc: 'Qw==' },
    dir: '',
  };
  const from = dbg.mark();
  dbg.send({ t: 'layout.capture', id: 1, layers: true, reset: true, scale: 2 });
  const tree = await dbg.next((m) => m.t === 'layout', from);
  const frame = await dbg.next((m) => m.t === 'layout.frame' && m.id === 1, from);
  assert.ok(captures.at(-1).tags.includes(10) && captures.at(-1).tags.includes(12));
  assert.equal(captures.at(-1).layers, true);
  assert.equal(captures.at(-1).scale, 2);
  const find = (node, test) => (test(node) ? node : node.children.reduce((found, child) => found || find(child, test), null));
  const title = find(tree.root, (n) => n.frame && n.frame[0] === 10 && n.frame[2] === 100);
  assert.equal(tree.lean, true);
  assert.equal(title.style, undefined);
  assert.deepEqual(title.frame, [10, 20, 100, 30]);
  assert.equal(frame.image, 'aa');
  assert.equal(frame.layers[title.id], 'cc');
  assert.equal(frame.order.length, 2);
  assert.ok(Object.values(frame.frames).some((f) => f[0] === 5 && f[3] === 8));

  const later = dbg.mark();
  dbg.send({ t: 'layout.capture', id: 20 });
  const full = await dbg.next((m) => m.t === 'layout', later);
  await dbg.next((m) => m.t === 'layout.frame' && m.id === 20, later);
  assert.equal(full.lean, false);
  assert.equal(find(full.root, (n) => n.id === title.id).style.color, 'red');

  const again = dbg.mark();
  commit();
  await tick(60);
  dbg.send({ t: 'layout.capture', id: 2 });
  await dbg.next((m) => m.t === 'layout.frame' && m.id === 2, again);
  await tick(60);
  dbg.send({ t: 'layout.capture', id: 21 });
  await dbg.next((m) => m.t === 'layout.frame' && m.id === 21, again);
  assert.equal(dbg.inbox.slice(again).some((m) => m.t === 'layout'), false);

  dbg.send({ t: 'layout.props', id: title.id });
  const details = await dbg.next((m) => m.t === 'layout.props', again);
  assert.equal(details.id, title.id);
  assert.equal(details.style.color, 'red');

  const lean = dbg.mark();
  const added = { ...host('RCTView', [0, 0, 0, 0], { testID: 'new-screen', style: { color: 'blue' } }), stateNode: { _nativeTag: 77 } };
  fiber.current.child.sibling = added;
  captured = { ...captured, nodes: [...captured.nodes, [77, 0, 0, 390, 844, 'bb']] };
  commit();
  await tick(60);
  dbg.send({ t: 'layout.capture', id: 22, lean: true });
  const changed = await dbg.next((m) => m.t === 'layout', lean);
  const shown = await dbg.next((m) => m.t === 'layout.frame' && m.id === 22, lean);
  const screen = find(changed.root, (n) => n.props.testID === 'new-screen');
  assert.equal(changed.lean, true);
  assert.equal(shown.layers[screen.id], 'bb');
  await tick(60);
  dbg.send({ t: 'layout.capture', id: 23, lean: true });
  await dbg.next((m) => m.t === 'layout.frame' && m.id === 23, lean);
  assert.equal(dbg.inbox.slice(lean).filter((m) => m.t === 'layout').length, 1);

  captured = { error: 'no activity' };
  dbg.send({ t: 'layout.capture', id: 3 });
  const failed = await dbg.next((m) => m.t === 'layout.frame' && m.id === 3, again);
  assert.equal(failed.error, 'no activity');
});

test('databases list tables and run queries', async () => {
  const people = [{ id: 1, name: 'Ann' }, { id: 2, name: 'Bob', age: 30 }];
  const from = dbg.mark();
  rentgen.trackDatabase('app.db', {
    kind: 'sqlite',
    tables: () => ['people'],
    query: async (sql) => {
      if (/fail/.test(sql)) throw new Error('no such table: fail');
      return { columns: ['id', 'name', 'age'], rows: people.map((p) => [p.id, p.name, p.age ?? null]) };
    },
  });
  const list = await dbg.next((m) => m.t === 'db.list', from);
  assert.deepEqual(list.databases, [{ name: 'app.db', kind: 'sqlite', tables: ['people'], error: '' }]);
  dbg.send({ t: 'db.query', name: 'app.db', sql: 'select * from people', id: 'q1' });
  const ok = await dbg.next((m) => m.t === 'db.result' && m.id === 'q1');
  assert.deepEqual(ok.rows, [[1, 'Ann', null], [2, 'Bob', 30]]);
  dbg.send({ t: 'db.query', name: 'app.db', sql: 'select * from fail', id: 'q2' });
  const bad = await dbg.next((m) => m.t === 'db.result' && m.id === 'q2');
  assert.match(bad.error, /no such table/);
});

test('realm adapter turns objects into rows', async () => {
  const { realmAdapter } = await import('../src/index.ts');
  const items = [{ _id: 'a', title: 'Milk', done: false }, { _id: 'b', title: 'Eggs', done: true }];
  const objects = (list) => Object.assign([...list], { filtered: (q) => objects(list.filter((i) => (q === 'done == true' ? i.done : true))) });
  const realm = { schema: [{ name: 'Task' }, { name: 'Tag', embedded: true }], objects: () => objects(items) };
  const adapter = realmAdapter(realm);
  assert.deepEqual(adapter.tables(), ['Task']);
  const r = adapter.query('Task where done == true');
  assert.deepEqual(r.columns, ['_id', 'title', 'done']);
  assert.deepEqual(r.rows, [['b', 'Eggs', true]]);
});

test('websocket frames are captured both ways', async () => {
  const echo = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((r) => echo.once('listening', r));
  echo.on('connection', (ws) => ws.on('message', (d) => ws.send('echo:' + d)));
  const from = dbg.mark();
  const url = 'ws://127.0.0.1:' + echo.address().port + '/chat';
  const ws = new WebSocket(url);
  await new Promise((r) => ws.addEventListener('open', r));
  ws.send('ping');
  await dbg.next((m) => m.t === 'ws.frame' && m.dir === 'in', from);
  ws.close();
  await dbg.next((m) => m.t === 'ws.state' && m.state === 'closed', from);
  const opened = dbg.inbox.slice(from).find((m) => m.t === 'ws.open');
  assert.equal(opened.url, url);
  const frames = dbg.inbox.slice(from).filter((m) => m.t === 'ws.frame' && m.id === opened.id);
  assert.deepEqual(frames.map((f) => [f.dir, f.data]), [['out', 'ping'], ['in', 'echo:ping']]);
  await new Promise((r) => echo.close(r));
});

test('navigation state is sent and can be driven', async () => {
  const listeners = [];
  let state = { type: 'stack', index: 0, routes: [{ key: 'home-1', name: 'Home' }] };
  const nav = {
    addListener: (event, fn) => {
      listeners.push(fn);
      return () => {};
    },
    getRootState: () => state,
    navigate: (name, params) => {
      state = { ...state, index: state.routes.length, routes: [...state.routes, { key: name + '-' + state.routes.length, name, params }] };
      listeners.forEach((fn) => fn());
    },
    canGoBack: () => state.index > 0,
    goBack: () => {
      state = { ...state, index: state.index - 1, routes: state.routes.slice(0, -1) };
      listeners.forEach((fn) => fn());
    },
  };
  const from = dbg.mark();
  rentgen.trackNavigation({ current: nav });
  const first = await dbg.next((m) => m.t === 'nav' && m.path.length, from);
  assert.deepEqual(first.path, ['Home']);
  dbg.send({ t: 'nav.navigate', name: 'Product', params: { id: 7 } });
  const event = await dbg.next((m) => m.t === 'nav.event', from);
  assert.equal(event.to, 'Product');
  const after = dbg.inbox.slice(from).filter((m) => m.t === 'nav').at(-1);
  assert.deepEqual(after.routes[1].params, { id: 7 });
  assert.equal(after.routes[1].focused, true);
  const back = dbg.mark();
  dbg.send({ t: 'nav.back' });
  const r = await dbg.next((m) => m.t === 'result' && m.name === 'nav.back', back);
  assert.equal(r.ok, true);
});

test('tanstack queries are listed and invalidated', async () => {
  const invalidated = [];
  const query = {
    queryHash: '["todos"]',
    queryKey: ['todos'],
    state: { status: 'success', fetchStatus: 'idle', data: [{ id: 1 }], dataUpdatedAt: 5 },
    isStale: () => false,
    getObserversCount: () => 2,
  };
  const subscribers = [];
  const client = {
    getQueryCache: () => ({ getAll: () => [query], subscribe: (fn) => (subscribers.push(fn), () => {}) }),
    invalidateQueries: async (filters) => invalidated.push(filters),
  };
  const from = dbg.mark();
  rentgen.trackQueryClient(client);
  const list = await dbg.next((m) => m.t === 'query.list' && m.queries.length, from);
  assert.deepEqual(list.queries[0].key, ['todos']);
  assert.equal(list.queries[0].observers, 2);
  dbg.send({ t: 'query.action', action: 'invalidate', hash: '["todos"]' });
  const r = await dbg.next((m) => m.t === 'result' && m.name === 'query.invalidate', from);
  assert.equal(r.ok, true);
  assert.deepEqual(invalidated, [{ queryKey: ['todos'], exact: true }]);
});

test('analytics calls are mirrored without changing behaviour', async () => {
  const sent = [];
  const amplitude = { track: (name, props) => (sent.push(name), 'ok') };
  rentgen.wrapAnalytics('Amplitude', amplitude);
  const from = dbg.mark();
  assert.equal(amplitude.track('Checkout', { total: 12 }), 'ok');
  rentgen.analytics('Firebase', 'screen_view', { screen: 'Cart' });
  const a = await dbg.next((m) => m.t === 'analytics' && m.provider === 'Amplitude', from);
  assert.deepEqual([a.name, a.kind, a.params], ['Checkout', 'event', { total: 12 }]);
  await dbg.next((m) => m.t === 'analytics' && m.provider === 'Firebase', from);
  assert.deepEqual(sent, ['Checkout']);
});

test('test pushes reach onPush handlers and deep links open', async () => {
  const got = [];
  const off = rentgen.onPush((p) => got.push(p));
  const from = dbg.mark();
  dbg.send({ t: 'push', payload: '{"title":"Sale","data":{"id":3}}' });
  const r = await dbg.next((m) => m.t === 'result' && m.name === 'push', from);
  assert.equal(r.ok, true);
  assert.deepEqual(got, [{ title: 'Sale', data: { id: 3 } }]);
  off();
  dbg.send({ t: 'deeplink', url: 'myapp://product/3' });
  await dbg.next((m) => m.t === 'result' && m.name === 'deeplink', from);
  assert.deepEqual(opened, ['myapp://product/3']);
});

test('push samples reach the debugger', async () => {
  const from = dbg.mark();
  rentgen.pushSamples([
    { name: 'Notifications', payload: { data: { to_screen: 'notifications' } } },
    { name: 'Car', payload: '{"data":{"action":"open_car","car_id":"1"}}' },
  ]);
  const m = await dbg.next((x) => x.t === 'push.samples', from);
  assert.deepEqual(m.list, [
    { name: 'Notifications', payload: '{"data":{"to_screen":"notifications"}}' },
    { name: 'Car', payload: '{"data":{"action":"open_car","car_id":"1"}}' },
  ]);
});

test('native logs are polled while enabled', async () => {
  logs.push({ ts: Date.now(), level: 'error', tag: 'OkHttp', msg: 'timeout' });
  const from = dbg.mark();
  dbg.send({ t: 'nlog.start' });
  const batch = await dbg.next((m) => m.t === 'nlog', from);
  assert.equal(batch.entries.at(-1).msg, 'timeout');
  dbg.send({ t: 'nlog.stop' });
  await dbg.next((m) => m.t === 'nlog.status' && m.running === false, from);
});

test('native crashes from the previous launch are sent after connect', async () => {
  const report = await dbg.next((m) => m.t === 'error' && m.kind === 'crash', 0);
  assert.equal(crashInstalls, 1);
  assert.equal(report.name, 'SIGSEGV');
  assert.equal(report.crash.type, 'signal');
  assert.deepEqual(crashes, []);
});
