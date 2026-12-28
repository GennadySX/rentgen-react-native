import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDebugger } from './debugger.mjs';

const { decodeUtf8, encodeUtf8 } = await import('../src/utils/utf8.ts');

test('utf8 matches the platform encoder and decoder', () => {
  const samples = ['', 'plain', 'Привет, žluťoučký', '漢字 かな 한글', '👩‍💻 🇨🇿', 'a\u0000b', '\ud800x', 'x\udc00', '𝒳'.repeat(9000), 'é'.repeat(20000)];
  for (const text of samples) {
    const bytes = new TextEncoder().encode(text);
    assert.deepEqual(encodeUtf8(text), bytes);
    assert.equal(decodeUtf8(bytes), new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes));
  }
  assert.equal(decodeUtf8(new Uint8Array([65, 0xff, 66, 0xe2, 0x82])), 'A\ufffdB\ufffd');
});

test('the secure channel works without TextDecoder and TextEncoder', async () => {
  const dbg = await startDebugger();
  const { Connection } = await import('../src/core/connection.ts');
  const saved = { TextDecoder: globalThis.TextDecoder, TextEncoder: globalThis.TextEncoder };
  const { SecureSession } = await import('../src/core/secure.ts');
  await fetch('data:,ready');
  delete globalThis.TextDecoder;
  delete globalThis.TextEncoder;
  const connection = new Connection();
  try {
    assert.equal(typeof new SecureSession().init(), 'string');
    connection.configure({ host: '127.0.0.1', port: dbg.port });
    connection.start({ onOpen: () => connection.sendRaw(JSON.stringify({ t: 'hello', app: 'Привет' })), onMessage() {}, onClose() {} });
    assert.equal((await dbg.next((m) => m.t === 'hello')).app, 'Привет');
  } finally {
    Object.assign(globalThis, saved);
    connection.started = false;
    await dbg.close();
    setTimeout(() => process.exit(process.exitCode ?? 0), 50).unref();
  }
});
