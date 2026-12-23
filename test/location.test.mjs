import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startDebugger } from './debugger.mjs';

const calls = [];
let nativeError = null;
const native = {
  locationInstall: () => calls.push(['install']),
  locationSet: async (fix) => {
    calls.push(['set', fix]);
    return nativeError;
  },
  locationClear: async () => {
    calls.push(['clear']);
    return null;
  },
};
const RN = { Platform: { OS: 'ios', Version: '18.0', constants: {} }, NativeModules: { RentgenNative: native } };
globalThis.require = (name) => {
  if (name === 'react-native') return RN;
  throw new Error('no ' + name);
};

const { default: rentgen } = await import('../src/index.ts');
const { parseFix } = await import('../src/features/location.ts');

let dbg;

before(async () => {
  dbg = await startDebugger();
  rentgen.connect({ name: 'Location', host: '127.0.0.1', port: dbg.port, force: true, console: false, network: false });
  await dbg.next((m) => m.t === 'hello');
});

after(async () => {
  await dbg.close();
  setTimeout(() => process.exit(0), 50).unref();
});

test('support is announced on connect', async () => {
  const status = await dbg.next((m) => m.t === 'location.status');
  assert.deepEqual(status, { t: 'location.status', supported: true, active: false });
  assert.deepEqual(calls, [['install']]);
});

test('location.set reaches the native module and is confirmed', async () => {
  const from = dbg.mark();
  dbg.send({ t: 'location.set', lat: 41.3, lon: 69.2, alt: 0, acc: 5, speed: 1.4, course: 90 });
  const status = await dbg.next((m) => m.t === 'location.status', from);
  assert.deepEqual(status, { t: 'location.status', supported: true, active: true, lat: 41.3, lon: 69.2, ok: true });
  assert.deepEqual(calls.at(-1), ['set', { lat: 41.3, lon: 69.2, alt: 0, acc: 5, speed: 1.4, course: 90 }]);
});

test('location.clear returns the real location', async () => {
  const from = dbg.mark();
  dbg.send({ t: 'location.clear' });
  const status = await dbg.next((m) => m.t === 'location.status', from);
  assert.deepEqual(status, { t: 'location.status', supported: true, active: false, ok: true });
  assert.deepEqual(calls.at(-1), ['clear']);
});

test('a native error and bad coordinates are reported', async () => {
  nativeError = 'This app does not use CoreLocation';
  let from = dbg.mark();
  dbg.send({ t: 'location.set', lat: 1, lon: 2 });
  let status = await dbg.next((m) => m.t === 'location.status', from);
  assert.equal(status.ok, false);
  assert.equal(status.active, false);
  assert.equal(status.error, 'This app does not use CoreLocation');
  nativeError = null;
  from = dbg.mark();
  dbg.send({ t: 'location.set', lat: 100, lon: 2 });
  status = await dbg.next((m) => m.t === 'location.status', from);
  assert.equal(status.error, 'Invalid coordinates');
});

test('parseFix fills defaults', () => {
  assert.deepEqual(parseFix({ lat: 1, lon: 2 }), { lat: 1, lon: 2, alt: 0, acc: 5, speed: -1, course: -1 });
  assert.equal(parseFix({ lat: '1', lon: 2 }), null);
  assert.equal(parseFix(null), null);
});
