import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startDebugger, tick } from './debugger.mjs';

const calls = [];
let native = {
  deviceStart: () => calls.push('start'),
  deviceStop: () => calls.push('stop'),
  deviceInfo: async () => ({ model: 'iPhone 17', battery: { level: 80, state: 'charging' } }),
  speedMeasure: async (step) => ({ ping: 12, down: 240.5, up: 30 })[step],
};
const RN = {
  get NativeModules() { return { RentgenNative: native }; },
  Platform: { OS: 'android', Version: 34, constants: { Manufacturer: 'Google', Model: 'Pixel 8' } },
  Dimensions: { get: () => ({ width: 412, height: 915, scale: 2.625 }) },
};
globalThis.require = (name) => {
  if (name === 'react-native') return RN;
  throw new Error('no ' + name);
};

const { default: rentgen } = await import('../src/index.ts');

let dbg;

before(async () => {
  dbg = await startDebugger();
  rentgen.connect({ name: 'Device', host: '127.0.0.1', port: dbg.port, force: true, console: false, network: false });
  await dbg.next((m) => m.t === 'hello');
});

after(async () => {
  await dbg.close();
  setTimeout(() => process.exit(0), 50).unref();
});

test('device info is sent while the card is open', async () => {
  dbg.send({ t: 'device.start' });
  const info = await dbg.next((m) => m.t === 'device.info');
  assert.equal(info.model, 'iPhone 17');
  assert.deepEqual(info.battery, { level: 80, state: 'charging' });
  assert.ok(info.ts > 0);
  dbg.send({ t: 'device.stop' });
  await tick(100);
  assert.deepEqual(calls, ['start', 'stop']);
});

test('speed test reports every step', async () => {
  dbg.send({ t: 'device.speed' });
  const ping = await dbg.next((m) => m.t === 'device.speed' && m.step === 'ping');
  assert.equal(ping.down, undefined);
  const up = await dbg.next((m) => m.t === 'device.speed' && m.step === 'up');
  assert.equal(up.down, 240.5);
  const done = await dbg.next((m) => m.t === 'device.speed' && m.step === 'done');
  assert.deepEqual([done.ping, done.down, done.up], [12, 240.5, 30]);
});

test('without the native module only the basics are sent, with a reason', async () => {
  native = null;
  dbg.send({ t: 'device.start' });
  const info = await dbg.next((m) => m.t === 'device.info' && m.error);
  assert.equal(info.model, 'Pixel 8');
  assert.equal(info.screen.width, 1082);
  assert.match(info.error, /rebuild the app/);
  dbg.send({ t: 'device.speed' });
  const failed = await dbg.next((m) => m.t === 'device.speed' && m.step === 'failed');
  assert.match(failed.error, /rebuild the app/);
  dbg.send({ t: 'device.stop' });
});
