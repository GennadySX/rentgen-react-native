import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startDebugger } from './debugger.mjs';

let saved = ['old'];
let failure = null;
const calls = [];
const native = {
  loadTopics: async () => saved.slice(),
  saveTopics: (topics) => { saved = topics; },
  firebaseTopic: async (subscribe, topic) => {
    calls.push([subscribe, topic]);
    if (failure) throw failure;
    return true;
  },
};
const RN = { Platform: { OS: 'android', Version: 34, constants: {} }, NativeModules: { RentgenNative: native } };
globalThis.require = (name) => {
  if (name === 'react-native') return RN;
  throw new Error('no ' + name);
};

const { default: rentgen } = await import('../src/index.ts');
const { normalizeTopic } = await import('../src/features/topics.ts');

let dbg;
const topicEvent = (topic, op) => (m) => m.t === 'push.topics' && m.event && m.event.topic === topic && m.event.op === op;

before(async () => {
  rentgen.trackTopicSubscribe('early');
  dbg = await startDebugger();
  rentgen.connect({ name: 'Topics', host: '127.0.0.1', port: dbg.port, force: true, console: false, network: false });
  await dbg.next((m) => m.t === 'hello');
});

after(async () => {
  await dbg.close();
  setTimeout(() => process.exit(0), 50).unref();
});

test('saved and early topics are sent on connect', async () => {
  const early = await dbg.next(topicEvent('early', 'subscribe'));
  assert.deepEqual(early.event, { op: 'subscribe', topic: 'early', ok: true });
  const snapshot = await dbg.next((m) => m.t === 'push.topics' && !m.event);
  assert.deepEqual(snapshot.topics, ['early', 'old']);
  assert.equal(typeof snapshot.ts, 'number');
  assert.deepEqual(saved, ['early', 'old']);
});

test('subscribeToTopic calls the native module and reports the result', async () => {
  await rentgen.subscribeToTopic('/topics/news');
  const ok = await dbg.next(topicEvent('news', 'subscribe'));
  assert.deepEqual(ok.topics, ['early', 'news', 'old']);
  assert.deepEqual(calls, [[true, 'news']]);
  failure = new Error('SERVICE_NOT_AVAILABLE');
  await assert.rejects(rentgen.unsubscribeFromTopic('news'), /SERVICE_NOT_AVAILABLE/);
  failure = null;
  const failed = await dbg.next(topicEvent('news', 'unsubscribe'));
  assert.deepEqual(failed.event, { op: 'unsubscribe', topic: 'news', ok: false, error: 'SERVICE_NOT_AVAILABLE' });
  assert.deepEqual(failed.topics, ['early', 'news', 'old']);
  assert.deepEqual(saved, ['early', 'news', 'old']);
  rentgen.trackTopicUnsubscribe('news');
  await dbg.next((m) => topicEvent('news', 'unsubscribe')(m) && m.event.ok);
  assert.deepEqual(saved, ['early', 'old']);
});

test('without the native module the topic is only recorded', async () => {
  RN.NativeModules.RentgenNative = undefined;
  try {
    await rentgen.subscribeToTopic('plain');
    const m = await dbg.next(topicEvent('plain', 'subscribe'));
    assert.equal(m.event.ok, true);
  } finally {
    RN.NativeModules.RentgenNative = native;
  }
});

test('trackFirebaseMessaging records the calls of the app once', async () => {
  class Messaging {
    log = [];
    async subscribeToTopic(topic, ...rest) {
      this.log.push(['sub', topic, ...rest]);
      if (topic === 'bad') throw new Error('[messaging/unknown] nope');
    }
    async unsubscribeFromTopic(topic) {
      this.log.push(['unsub', topic]);
    }
  }
  const messaging = new Messaging();
  calls.length = 0;
  const off = rentgen.trackFirebaseMessaging(() => messaging);
  const from = dbg.mark();
  await messaging.subscribeToTopic('app', 'extra');
  await dbg.next(topicEvent('app', 'subscribe'), from);
  await assert.rejects(messaging.subscribeToTopic('bad'), /nope/);
  const bad = await dbg.next(topicEvent('bad', 'subscribe'), from);
  assert.equal(bad.event.error, '[messaging/unknown] nope');
  await rentgen.unsubscribeFromTopic('app');
  await dbg.next(topicEvent('app', 'unsubscribe'), from);
  assert.deepEqual(messaging.log, [['sub', 'app', 'extra'], ['sub', 'bad'], ['unsub', 'app']]);
  assert.deepEqual(calls, []);
  assert.equal(dbg.inbox.slice(from).filter(topicEvent('app', 'unsubscribe')).length, 1);
  off();
  await messaging.subscribeToTopic('silent');
  await rentgen.subscribeToTopic('last');
  await dbg.next(topicEvent('last', 'subscribe'), from);
  assert.equal(dbg.inbox.some(topicEvent('silent', 'subscribe')), false);
  assert.deepEqual(calls, [[true, 'last']]);
});

test('names are normalized', () => {
  assert.equal(normalizeTopic(' /topics/a '), 'a');
  assert.equal(normalizeTopic(undefined), '');
});
