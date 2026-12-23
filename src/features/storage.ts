import type { Connection } from '../core/connection';
import type { StorageAdapter } from '../types';
import { g } from '../utils/global';

const STORAGE_DEBOUNCE_MS = 400;

export function asyncStorageAdapter(asyncStorage: any): StorageAdapter {
  return {
    all: async () => {
      const keys: string[] = await asyncStorage.getAllKeys();
      const pairs: Array<[string, string | null]> = await asyncStorage.multiGet(keys);
      const out: Record<string, string> = {};
      for (const [key, value] of pairs) out[key] = value === null ? 'null' : value;
      return out;
    },
    set: (key, value) => asyncStorage.setItem(key, value),
    remove: (key) => asyncStorage.removeItem(key),
  };
}

export function mmkvAdapter(mmkv: any): StorageAdapter {
  return {
    all: () => {
      const out: Record<string, string> = {};
      const keys: string[] = mmkv.getAllKeys();
      for (const key of keys) {
        let value: unknown = mmkv.getString(key);
        if (value === undefined) value = mmkv.getNumber(key);
        if (value === undefined) value = mmkv.getBoolean(key);
        out[key] = value === undefined ? '' : String(value);
      }
      return out;
    },
    set: (key, value) => mmkv.set(key, value),
    remove: (key) => {
      if (typeof mmkv.remove === 'function') mmkv.remove(key);
      else mmkv.delete(key);
    },
  };
}

export class StorageTracker {
  private readonly connection: Connection;
  private readonly adapters = new Map<string, StorageAdapter>();
  private readonly timers = new Map<string, any>();

  constructor(connection: Connection) {
    this.connection = connection;
  }

  has(name: string): boolean {
    return this.adapters.has(name);
  }

  track(name: string, adapter: StorageAdapter): void {
    this.adapters.set(name, adapter);
    this.push(name);
  }

  schedule(name: string): void {
    if (this.timers.has(name)) return;
    this.timers.set(
      name,
      g.setTimeout(() => {
        this.timers.delete(name);
        this.push(name);
      }, STORAGE_DEBOUNCE_MS),
    );
  }

  pushAll(): void {
    this.adapters.forEach((_adapter, name) => this.push(name));
  }

  set(name: string, key: string, value: string): void {
    const adapter = this.adapters.get(name);
    if (!adapter) return;
    Promise.resolve(adapter.set(key, value))
      .then(() => this.push(name))
      .catch((e) => this.connection.result('storage.set', false, String(e)));
  }

  remove(name: string, key: string): void {
    const adapter = this.adapters.get(name);
    if (!adapter) return;
    Promise.resolve(adapter.remove(key))
      .then(() => this.push(name))
      .catch((e) => this.connection.result('storage.remove', false, String(e)));
  }

  private push(name: string): void {
    const adapter = this.adapters.get(name);
    if (!adapter || !this.connection.open) return;
    Promise.resolve()
      .then(() => adapter.all())
      .then((items) => this.connection.emit({ t: 'storage', name, items }))
      .catch((e) => this.connection.result('storage', false, String(e)));
  }
}
