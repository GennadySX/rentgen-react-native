import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { startDebugger } from './debugger.mjs';

let settings = {};
let os = 'ios';
globalThis.require = (name) => {
  if (name !== 'react-native') throw new Error('no ' + name);
  return { Platform: { OS: os }, NativeModules: {}, Settings: { get: (key) => settings[key] } };
};

const { launchPort } = await import('../src/core/device.ts');
const { default: rentgen } = await import('../src/index.ts');

after(() => setTimeout(() => process.exit(0), 50).unref());

test('the launch argument is read only on iOS and only when it is a port', () => {
  assert.equal(launchPort(), null);
  settings = { RentgenPort: '51234' };
  assert.equal(launchPort(), 51234);
  settings = { RentgenPort: 'abc' };
  assert.equal(launchPort(), null);
  os = 'android';
  settings = { RentgenPort: '51234' };
  assert.equal(launchPort(), null);
  os = 'ios';
});

test('the launch argument wins over the host and port from connect()', async () => {
  const dbg = await startDebugger();
  settings = { RentgenPort: String(dbg.port) };
  rentgen.connect({ name: 'Launch', host: '192.0.2.1', port: 1, force: true, console: false, network: false });
  const hello = await dbg.next((m) => m.t === 'hello');
  assert.equal(hello.app, 'Launch');
  await dbg.close();
});
