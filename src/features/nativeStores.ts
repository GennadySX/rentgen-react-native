import { nativeModule } from '../core/device';
import type { StorageAdapter } from '../types';
import type { DatabaseAdapter, QueryResult } from './database/adapters';

const MAX_ROWS = 1000;

type NativeStore = { id: string; name: string; readOnly?: boolean };
type NativeFile = { name: string; path: string };

function native(method: string): any {
  const module = nativeModule();
  return module && typeof module[method] === 'function' ? module : null;
}

function storeAdapter(id: string): StorageAdapter {
  return {
    all: async () => {
      const values = await native('storeRead').storeRead(id);
      const out: Record<string, string> = {};
      for (const key of Object.keys(values || {})) out[key] = String(values[key]);
      return out;
    },
    set: async (key, value) => {
      await native('storeSet').storeSet(id, key, value);
    },
    remove: async (key) => {
      await native('storeRemove').storeRemove(id, key);
    },
  };
}

function fileAdapter(path: string): DatabaseAdapter {
  const run = async (sql: string): Promise<QueryResult> => {
    const result = await native('dbQuery').dbQuery(path, sql, MAX_ROWS);
    const rows: unknown[][] = Array.isArray(result && result.rows) ? result.rows : [];
    const total = Number(result && result.total) || rows.length;
    while (rows.length < total) rows.push([]);
    return { columns: Array.isArray(result && result.columns) ? result.columns.map(String) : [], rows };
  };
  const tables = async () => {
    const result = await run(
      "SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' AND name NOT IN ('android_metadata','room_master_table') ORDER BY name",
    );
    return result.rows.filter((r) => r.length).map((r) => String(r[0]));
  };
  return { kind: 'sqlite', query: run, tables };
}

export class NativeStores {
  private readonly suites: string[] = [];
  private readonly names = new Map<string, string>();

  addSuite(suite: string, name?: string): void {
    if (!this.suites.includes(suite)) this.suites.push(suite);
    if (name) this.names.set('defaults:' + suite, name);
  }

  get available(): boolean {
    return !!native('storeList');
  }

  async stores(): Promise<Array<[string, StorageAdapter]>> {
    const module = native('storeList');
    if (!module) return [];
    const list: NativeStore[] = (await module.storeList(this.suites.slice())) || [];
    return list.map((s) => [this.names.get(s.id) || s.name, storeAdapter(s.id)]);
  }

  async databases(): Promise<Array<[string, DatabaseAdapter]>> {
    const module = native('dbFiles');
    if (!module) return [];
    const list: NativeFile[] = (await module.dbFiles()) || [];
    return list.map((f) => [f.name, fileAdapter(f.path)]);
  }
}
