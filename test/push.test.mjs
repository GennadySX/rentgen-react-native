import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startDebugger } from './debugger.mjs';

const delivered = [];
let nativeResult = 'firebase: com.example.MyMessagingService.onMessageReceived';
const native = {
  deliverPush: async (json) => {
    delivered.push(JSON.parse(json));
    if (nativeResult instanceof Error) throw nativeResult;
    return nativeResult;
  },
};
const RN = { Platform: { OS: 'android', Version: 34, constants: {} }, NativeModules: { RentgenNative: native } };
globalThis.require = (name) => {
  if (name === 'react-native') return RN;
  throw new Error('no ' + name);
};

const { default: rentgen } = await import('../src/index.ts');
const { fcmExtras, apnsUserInfo, stringifyPushValue } = await import('../src/features/push.ts');

let dbg;

before(async () => {
  rentgen.setPushToken('fcm-token-1', { env: 'production' });
  dbg = await startDebugger();
  rentgen.connect({ name: 'Push', host: '127.0.0.1', port: dbg.port, force: true, console: false, network: false });
  await dbg.next((m) => m.t === 'hello');
});

after(async () => {
  await dbg.close();
  setTimeout(() => process.exit(0), 50).unref();
});

test('a token set before connecting is sent once after hello', async () => {
  const msg = await dbg.next((m) => m.t === 'push.token');
  assert.deepEqual(msg, { t: 'push.token', token: 'fcm-token-1', platform: 'android', env: 'production' });
  const helloAt = dbg.inbox.findIndex((m) => m.t === 'hello');
  const tokens = dbg.inbox.filter((m) => m.t === 'push.token');
  assert.ok(dbg.inbox.indexOf(msg) > helloAt);
  assert.equal(tokens.length, 1);
});

test('setPushToken while connected sends push.token right away without env', async () => {
  const from = dbg.mark();
  rentgen.setPushToken('fcm-token-2');
  const msg = await dbg.next((m) => m.t === 'push.token', from);
  assert.deepEqual(msg, { t: 'push.token', token: 'fcm-token-2', platform: 'android' });
});

test('push.deliver reaches onPush handlers and the native module', async () => {
  const got = [];
  const offA = rentgen.onPush((p) => got.push(['a', p]));
  const offB = rentgen.onPush((p) => got.push(['b', p]));
  delivered.length = 0;
  const from = dbg.mark();
  dbg.send({ t: 'push.deliver', payload: '{"title":"Sale","body":"50% off","data":{"id":3,"deep":{"x":true}},"campaign":"winter"}' });
  const r = await dbg.next((m) => m.t === 'result' && m.name === 'push.deliver', from);
  assert.equal(r.ok, true);
  assert.equal(r.msg, 'onPush handlers (2) + firebase: com.example.MyMessagingService.onMessageReceived');
  const payload = { title: 'Sale', body: '50% off', data: { id: 3, deep: { x: true } }, campaign: 'winter' };
  assert.deepEqual(got, [['a', payload], ['b', payload]]);
  assert.equal(delivered.length, 1);
  const extras = delivered[0];
  assert.match(extras['google.message_id'], /^rentgen-\d+$/);
  assert.equal(extras.from, 'rentgen');
  assert.equal(extras['gcm.n.e'], '1');
  assert.equal(extras['gcm.notification.title'], 'Sale');
  assert.equal(extras['gcm.notification.body'], '50% off');
  assert.equal(extras.id, '3');
  assert.equal(extras.deep, '{"x":true}');
  assert.equal(extras.campaign, 'winter');
  offA();
  offB();
});

test('push.deliver accepts an object payload and works without handlers', async () => {
  delivered.length = 0;
  nativeResult = 'local notification (channel rentgen_push)';
  const from = dbg.mark();
  dbg.send({ t: 'push.deliver', payload: { aps: { alert: 'Hi' }, order: 7 } });
  const r = await dbg.next((m) => m.t === 'result' && m.name === 'push.deliver', from);
  assert.equal(r.ok, true);
  assert.equal(r.msg, 'local notification (channel rentgen_push)');
  assert.equal(delivered[0]['gcm.notification.body'], 'Hi');
  assert.equal(delivered[0]['gcm.notification.title'], undefined);
  assert.equal(delivered[0].order, '7');
  assert.equal(delivered[0].aps, undefined);
});

test('native failure and handler failure are reported', async () => {
  nativeResult = new Error('Notifications are disabled for this app');
  const off = rentgen.onPush(() => {
    throw new Error('boom');
  });
  const from = dbg.mark();
  dbg.send({ t: 'push.deliver', payload: '{"body":"x"}' });
  const r = await dbg.next((m) => m.t === 'result' && m.name === 'push.deliver', from);
  assert.equal(r.ok, false);
  assert.equal(r.msg, 'onPush handler failed: boom; Notifications are disabled for this app');
  off();
  nativeResult = 'ok';
});

test('without the native module only handlers are used', async () => {
  RN.NativeModules.RentgenNative = undefined;
  try {
    const from = dbg.mark();
    dbg.send({ t: 'push.deliver', payload: '{"body":"x"}' });
    const none = await dbg.next((m) => m.t === 'result' && m.name === 'push.deliver', from);
    assert.equal(none.ok, false);
    assert.match(none.msg, /No push handler and no native module/);
    const got = [];
    const off = rentgen.onPush((p) => got.push(p));
    const from2 = dbg.mark();
    dbg.send({ t: 'push.deliver', payload: 'plain text' });
    const r = await dbg.next((m) => m.t === 'result' && m.name === 'push.deliver', from2);
    assert.equal(r.ok, true);
    assert.equal(r.msg, 'onPush handlers (1)');
    assert.deepEqual(got, [{ body: 'plain text' }]);
    off();
  } finally {
    RN.NativeModules.RentgenNative = native;
  }
});

test('ios gets an APNs userInfo', async () => {
  RN.Platform.OS = 'ios';
  delivered.length = 0;
  try {
    const from = dbg.mark();
    dbg.send({ t: 'push.deliver', payload: '{"title":"T","badge":2,"data":{"id":1}}' });
    await dbg.next((m) => m.t === 'result' && m.name === 'push.deliver', from);
    const info = delivered[0];
    assert.deepEqual(info.aps, { alert: { title: 'T' }, sound: 'default', badge: 2 });
    assert.equal(info.id, 1);
    assert.match(info['gcm.message_id'], /^rentgen-\d+$/);
  } finally {
    RN.Platform.OS = 'android';
  }
});

test('fcmExtras follows the desktop conversion', () => {
  assert.deepEqual(fcmExtras({ data: 'raw', flag: false, n: null, list: [1, 2], sound: 'x', badge: 1 }, 5), {
    'google.message_id': 'rentgen-5',
    from: 'rentgen',
    data: 'raw',
    flag: 'false',
    n: '',
    list: '[1,2]',
  });
  assert.deepEqual(fcmExtras({ aps: { alert: { title: 'A', body: 'B' }, badge: 3 }, data: { k: 1 }, x: 'y' }, 6), {
    'google.message_id': 'rentgen-6',
    from: 'rentgen',
    'gcm.n.e': '1',
    'gcm.notification.title': 'A',
    'gcm.notification.body': 'B',
    x: 'y',
    k: '1',
  });
  assert.equal(stringifyPushValue(1.5), '1.5');
});

test('apnsUserInfo follows the desktop conversion', () => {
  assert.deepEqual(apnsUserInfo({ data: { id: 1 }, extra: 'e' }, 9), {
    id: 1,
    extra: 'e',
    aps: { 'content-available': 1 },
    'gcm.message_id': 'rentgen-9',
  });
  assert.deepEqual(apnsUserInfo({ title: 'T', subtitle: 'S', body: 'B', sound: 'ping.caf' }, 9), {
    aps: { alert: { title: 'T', subtitle: 'S', body: 'B' }, sound: 'ping.caf' },
    'gcm.message_id': 'rentgen-9',
  });
  const raw = { aps: { alert: 'Hi' }, 'gcm.message_id': 'keep' };
  assert.deepEqual(apnsUserInfo(raw, 9), raw);
});
