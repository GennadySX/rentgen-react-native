import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { startDebugger, makeCert, vectors, tick } from './debugger.mjs';

const { SecureSession, fromBase64, toBase64 } = await import('../src/core/secure.ts');
const { Connection } = await import('../src/core/connection.ts');

const open = [];
after(() => {
  for (const c of open) c.started = false;
  setTimeout(() => process.exit(0), 50).unref();
});

function connect(port) {
  const connection = new Connection();
  open.push(connection);
  const events = { opened: 0, messages: [] };
  connection.configure({ host: '127.0.0.1', port });
  connection.start({
    onOpen: () => {
      events.opened++;
      connection.sendRaw(JSON.stringify({ t: 'hello', app: 'Secure' }));
    },
    onMessage: (m) => events.messages.push(m),
    onClose: () => {},
  });
  return { connection, events };
}

test('base64 helpers round-trip', () => {
  const bytes = Uint8Array.from({ length: 70 }, (_, i) => (i * 37) & 255);
  assert.deepEqual(fromBase64(toBase64(bytes)), bytes);
  assert.equal(toBase64(new Uint8Array([1, 2])), Buffer.from([1, 2]).toString('base64'));
});

test('reproduces the published test vectors', () => {
  const session = new SecureSession(fromBase64(vectors.sdkEphemeralSeed), fromBase64(vectors.sdkNonce));
  const init = JSON.parse(session.init());
  assert.equal(init.epk, vectors.sdkEphemeralPublic);
  const realNow = Date.now;
  Date.now = () => 1797000000000;
  try {
    assert.ok(session.accept({ t: 'sec.cert', v: 1, cert: vectors.cert, epk: vectors.desktopEphemeralPublic, sig: vectors.signature }));
  } finally {
    Date.now = realNow;
  }
  const first = vectors.frames[0];
  assert.equal(JSON.parse(session.seal(first.plaintext)).c, first.sealed);
  assert.equal(session.open({ t: 'enc', c: vectors.frames[1].sealed }), vectors.frames[1].plaintext);
  assert.equal(JSON.parse(session.seal(first.plaintext)).c, vectors.frames[2].sealed);
});

test('talks to a debugger with a valid RentGen certificate, encrypted', async () => {
  const dbg = await startDebugger();
  const { events } = connect(dbg.port);
  const hello = await dbg.next((m) => m.t === 'hello');
  assert.equal(hello.app, 'Secure');
  assert.equal(dbg.inits.length, 1);
  dbg.send({ t: 'run', name: 'x' });
  await tick(50);
  assert.deepEqual(events.messages, [{ t: 'run', name: 'x' }]);
  await dbg.close();
});

test('refuses a debugger whose certificate is not signed by RentGen', async () => {
  const dbg = await startDebugger({ rootSeed: Buffer.alloc(32, 9).toString('base64') });
  const { events } = connect(dbg.port);
  await tick(300);
  assert.equal(events.opened, 0);
  assert.equal(dbg.inbox.length, 0);
  assert.ok(dbg.inits.length >= 1);
  await dbg.close();
});

test('refuses a debugger that cannot sign with the certified key', async () => {
  const dbg = await startDebugger({ signer: generateKeyPairSync('ed25519').privateKey });
  const { events } = connect(dbg.port);
  await tick(300);
  assert.equal(events.opened, 0);
  assert.equal(dbg.inbox.length, 0);
  await dbg.close();
});

test('refuses an expired certificate', async () => {
  const dbg = await startDebugger({ cert: makeCert(Buffer.alloc(32, 1).toString('base64'), 'gTl3Dqh9F19Wo1Rmw0x+zMuNipG07jeiXfYPW4/Js5Q=', { exp: Date.now() - 3 * 86400000 }) });
  const { events } = connect(dbg.port);
  await tick(300);
  assert.equal(events.opened, 0);
  await dbg.close();
});

test('sends nothing to an old debugger that ignores the handshake', async () => {
  const dbg = await startDebugger({ silent: true });
  const { events } = connect(dbg.port);
  await tick(300);
  assert.equal(events.opened, 0);
  assert.equal(dbg.inbox.length, 0);
  await dbg.close();
});

test('drops the connection on a tampered or plain frame', async () => {
  const dbg = await startDebugger();
  const { events } = connect(dbg.port);
  await dbg.next((m) => m.t === 'hello');
  dbg.sendPlain({ t: 'run', name: 'plain' });
  await tick(100);
  assert.equal(events.messages.length, 0);
  await dbg.close();
});
