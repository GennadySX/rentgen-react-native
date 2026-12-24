import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startDebugger, tick } from './debugger.mjs';
import { FakeXHR, backend, route } from './fake-xhr.mjs';

globalThis.XMLHttpRequest = FakeXHR;
globalThis.FileReader = class {
  readAsDataURL(blob) {
    blob.arrayBuffer().then((data) => {
      this.result = `data:${blob.type};base64,${Buffer.from(data).toString('base64')}`;
      this.onload();
    });
  }
};
const { default: rentgen } = await import('../src/index.ts');

const PROTO = { 'Content-Type': 'application/x-protobuf' };
const bytes = Uint8Array.from([8, 255, 1]);
let dbg;

before(async () => {
  dbg = await startDebugger();
  rentgen.connect({ name: 'Binary', host: '127.0.0.1', port: dbg.port, force: true });
  await dbg.next((m) => m.t === 'hello');
});

after(async () => {
  await dbg.close();
  setTimeout(() => process.exit(0), 50).unref();
});

const send = (url, body, responseType, headers = PROTO) => new Promise((resolve) => {
  const x = new XMLHttpRequest();
  x.open('POST', url, true);
  x.responseType = responseType;
  for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
  x.addEventListener('loadend', () => resolve(x));
  x.send(body);
});

test('protobuf bodies are sent as bytes', async () => {
  route('POST', 'https://api.test/array', 200, bytes.buffer, PROTO);
  route('POST', 'https://api.test/blob', 200, new Blob([bytes], { type: 'application/x-protobuf' }), PROTO);
  route('POST', 'https://api.test/image', 200, new Blob([bytes], { type: 'image/png' }), { 'Content-Type': 'image/png' });
  for (const [path, type, raw] of [['array', 'arraybuffer', 'CP8B'], ['blob', 'blob', 'CP8B'], ['image', 'blob', undefined]]) {
    const from = dbg.mark();
    await send(`https://api.test/${path}`, bytes, type);
    const end = await dbg.next((m) => m.t === 'net.end', from);
    const start = dbg.inbox.slice(from).find((m) => m.t === 'net.start');
    assert.equal(start.bodyB64, 'CP8B');
    assert.equal(end.bodyB64, raw);
    assert.match(end.body, /3 bytes/);
  }
});

test('a rule keeps the bytes', async () => {
  dbg.send({ t: 'rules', list: [{ id: 'd', enabled: true, method: '*', url: 'api.test/array', action: 'delay', delayMs: 1 }] });
  await tick();
  const from = dbg.mark();
  await send('https://api.test/array', bytes, 'arraybuffer');
  const end = await dbg.next((m) => m.t === 'net.end', from);
  assert.equal(end.rule ?? dbg.inbox.slice(from).find((m) => m.t === 'net.start').rule, 'd');
  assert.equal(end.bodyB64, 'CP8B');
  assert.deepEqual(new Uint8Array(backend.calls.at(-1).body), bytes);
});

test('repeat sends the original bytes', async () => {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => calls.push(init);
  dbg.send({ t: 'net.repeat', method: 'POST', url: 'https://api.test/array', headers: PROTO, body: '[Binary 3 bytes]', bodyB64: 'CP8B' });
  await tick();
  globalThis.fetch = original;
  assert.deepEqual(calls[0].body, bytes);
});
