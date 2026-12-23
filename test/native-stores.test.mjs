import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startDebugger, tick } from './debugger.mjs';

const stores = {
  'defaults:standard': { theme: 'dark', count: 3 },
  'defaults:group.app': { token: 'x' },
  'datastore:settings': { onboarded: true },
};
const writes = [];
const queries = [];
const RN = {
  NativeModules: {
    RentgenNative: {
      storeList: async (suites) => [
        { id: 'defaults:standard', name: 'UserDefaults' },
        ...suites.map((s) => ({ id: 'defaults:' + s, name: 'UserDefaults (' + s + ')' })),
        { id: 'datastore:settings', name: 'DataStore (settings)', readOnly: true },
      ],
      storeRead: async (id) => stores[id] || {},
      storeSet: async (id, key, value) => {
        if (id.startsWith('datastore:')) throw new Error('DataStore is read-only');
        writes.push(['set', id, key, value]);
        stores[id][key] = value;
      },
      storeRemove: async (id, key) => {
        writes.push(['remove', id, key]);
        delete stores[id][key];
      },
      dbFiles: async () => [{ name: 'app.sqlite', path: '/data/app.sqlite' }],
      dbQuery: async (path, sql, limit) => {
        queries.push([path, sql, limit]);
        if (sql.includes('sqlite_master')) return { columns: ['name'], rows: [['cars'], ['users']], total: 2 };
        if (sql.startsWith('SELECT * FROM "cars"')) return { columns: ['id', 'model'], rows: [[1, 'Supra']], total: 1 };
        throw new Error('no such table');
      },
    },
  },
};
globalThis.require = (name) => {
  if (name === 'react-native') return RN;
  throw new Error('no ' + name);
};

const { default: rentgen } = await import('../src/index.ts');

let dbg;

before(async () => {
  dbg = await startDebugger();
  rentgen.trackUserDefaults('group.app', 'Shared');
  rentgen.connect({ name: 'Natives', host: '127.0.0.1', port: dbg.port, force: true, console: false, network: false });
  await dbg.next((m) => m.t === 'hello');
});

after(async () => {
  await dbg.close();
  setTimeout(() => process.exit(0), 50).unref();
});

test('native stores show up in the storage tab', async () => {
  const std = await dbg.next((m) => m.t === 'storage' && m.name === 'UserDefaults');
  assert.deepEqual(std.items, { theme: 'dark', count: '3' });
  const shared = await dbg.next((m) => m.t === 'storage' && m.name === 'Shared');
  assert.deepEqual(shared.items, { token: 'x' });
  const ds = await dbg.next((m) => m.t === 'storage' && m.name === 'DataStore (settings)');
  assert.deepEqual(ds.items, { onboarded: 'true' });
});

test('native stores can be edited', async () => {
  const from = dbg.mark();
  dbg.send({ t: 'storage.set', name: 'UserDefaults', key: 'theme', value: 'light' });
  const msg = await dbg.next((m) => m.t === 'storage' && m.name === 'UserDefaults' && m.items.theme === 'light', from);
  assert.equal(msg.items.theme, 'light');
  dbg.send({ t: 'storage.remove', name: 'UserDefaults', key: 'count' });
  await tick(50);
  assert.deepEqual(writes, [['set', 'defaults:standard', 'theme', 'light'], ['remove', 'defaults:standard', 'count']]);
});

test('app sqlite files are listed and queried', async () => {
  const from = dbg.mark();
  dbg.send({ t: 'db.refresh' });
  const list = await dbg.next((m) => m.t === 'db.list' && m.databases.some((d) => d.name === 'app.sqlite'), from);
  const db = list.databases.find((d) => d.name === 'app.sqlite');
  assert.equal(db.kind, 'sqlite');
  assert.deepEqual(db.tables, ['cars', 'users']);
  dbg.send({ t: 'db.query', id: 'q1', name: 'app.sqlite', sql: 'SELECT * FROM "cars" LIMIT 200' });
  const res = await dbg.next((m) => m.t === 'db.result' && m.id === 'q1');
  assert.equal(res.error, '');
  assert.deepEqual(res.columns, ['id', 'model']);
  assert.deepEqual(res.rows, [[1, 'Supra']]);
  dbg.send({ t: 'db.query', id: 'q2', name: 'app.sqlite', sql: 'SELECT * FROM nope' });
  const bad = await dbg.next((m) => m.t === 'db.result' && m.id === 'q2');
  assert.match(bad.error, /no such table/);
  assert.equal(queries[0][0], '/data/app.sqlite');
});
