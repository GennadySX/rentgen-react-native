import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startDebugger } from './debugger.mjs';

const files = new Map([
  ['caches/com.hackemist.SDImageCache/default/a1b2', { size: 2048, kind: 'image', owner: 'SDWebImage', data: 'iVBORw0KGgo=' }],
  ['tmp/upload.json', { size: 120, kind: 'data', owner: 'Files', data: 'e30=' }],
]);

const fakeNative = {
  cacheList: async (limit) => {
    const list = [...files.entries()].map(([key, f]) => {
      const [root, ...rest] = key.split('/');
      return { root, path: rest.join('/'), size: f.size, mtime: 1, kind: f.kind, owner: f.owner };
    });
    const roots = ['caches', 'tmp'].map((id) => {
      const own = list.filter((f) => f.root === id);
      return { id, name: id, path: '/' + id, size: own.reduce((s, f) => s + f.size, 0), count: own.length };
    });
    return { roots, files: list.slice(0, limit), total: list.length };
  },
  cacheRead: async (root, path, maxBytes) => {
    const f = files.get(root + '/' + path);
    if (!f) throw new Error('File is outside the cache or missing');
    return { root, path, size: f.size, mime: f.kind === 'image' ? 'image/png' : 'application/octet-stream', ...(f.size <= maxBytes ? { data: f.data } : {}) };
  },
  cacheDelete: async (root, path) => files.delete(root + '/' + path),
};

const RN = { NativeModules: { RentgenNative: fakeNative } };
globalThis.require = (name) => {
  if (name === 'react-native') return RN;
  throw new Error('no ' + name);
};

const { default: rentgen } = await import('../src/index.ts');

let dbg;

before(async () => {
  dbg = await startDebugger();
  rentgen.connect({ name: 'CacheApp', host: '127.0.0.1', port: dbg.port, force: true, console: false, network: false });
  await dbg.next((m) => m.t === 'hello');
});

after(async () => {
  await dbg.close();
  setTimeout(() => process.exit(0), 50).unref();
});

test('cache.refresh lists roots and files with sizes', async () => {
  const from = dbg.mark();
  dbg.send({ t: 'cache.refresh' });
  const cache = await dbg.next((m) => m.t === 'cache', from);
  assert.equal(cache.total, 2);
  assert.deepEqual(cache.roots.map((r) => [r.id, r.size, r.count]), [['caches', 2048, 1], ['tmp', 120, 1]]);
  const image = cache.files.find((f) => f.kind === 'image');
  assert.equal(image.owner, 'SDWebImage');
  assert.equal(image.path, 'com.hackemist.SDImageCache/default/a1b2');
});

test('cache.read returns the file as base64 with its mime type', async () => {
  const from = dbg.mark();
  dbg.send({ t: 'cache.read', root: 'caches', path: 'com.hackemist.SDImageCache/default/a1b2' });
  const file = await dbg.next((m) => m.t === 'cache.file', from);
  assert.equal(file.mime, 'image/png');
  assert.equal(file.data, 'iVBORw0KGgo=');
});

test('cache.read reports a missing file', async () => {
  const from = dbg.mark();
  dbg.send({ t: 'cache.read', root: 'caches', path: '../secret' });
  const file = await dbg.next((m) => m.t === 'cache.file', from);
  assert.match(file.error, /outside the cache/);
});

test('cache.delete removes a file and sends a fresh list', async () => {
  const from = dbg.mark();
  dbg.send({ t: 'cache.delete', root: 'tmp', path: 'upload.json' });
  const result = await dbg.next((m) => m.t === 'result', from);
  assert.equal(result.ok, true);
  const cache = await dbg.next((m) => m.t === 'cache', from);
  assert.equal(cache.total, 1);
});

test('without the native module the list carries an error', async () => {
  RN.NativeModules.RentgenNative = undefined;
  const from = dbg.mark();
  dbg.send({ t: 'cache.refresh' });
  const cache = await dbg.next((m) => m.t === 'cache', from);
  RN.NativeModules.RentgenNative = fakeNative;
  assert.match(cache.error, /not linked/);
  assert.deepEqual(cache.files, []);
});
