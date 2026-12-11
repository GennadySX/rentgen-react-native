import type { Connection } from '../core/connection';
import { nativeModule } from '../core/device';
import { formatArg } from '../utils/serialize';

const MAX_FILES = 3000;
const MAX_PREVIEW_BYTES = 3 * 1024 * 1024;
const NO_NATIVE = 'Native module RentgenNative is not linked: rebuild the app after installing rentgen-react-native';

export class CacheInspector {
  private readonly connection: Connection;

  constructor(connection: Connection) {
    this.connection = connection;
  }

  refresh(): void {
    const native = nativeModule();
    if (!native || typeof native.cacheList !== 'function') {
      this.connection.emit({ t: 'cache', roots: [], files: [], total: 0, error: NO_NATIVE });
      return;
    }
    Promise.resolve()
      .then(() => native.cacheList(MAX_FILES))
      .then((data: any) => this.connection.emit({ t: 'cache', ...data, ts: Date.now() }))
      .catch((e: unknown) => this.connection.emit({ t: 'cache', roots: [], files: [], total: 0, error: formatArg(e) }));
  }

  read(root: string, path: string): void {
    const native = nativeModule();
    if (!native || typeof native.cacheRead !== 'function') {
      this.connection.emit({ t: 'cache.file', root, path, error: NO_NATIVE });
      return;
    }
    Promise.resolve()
      .then(() => native.cacheRead(root, path, MAX_PREVIEW_BYTES))
      .then((data: any) => this.connection.emit({ t: 'cache.file', ...data }))
      .catch((e: unknown) => this.connection.emit({ t: 'cache.file', root, path, error: formatArg(e) }));
  }

  remove(root: string, path: string): void {
    const native = nativeModule();
    const label = path ? 'cache.delete ' + path : 'cache.clear ' + root;
    if (!native || typeof native.cacheDelete !== 'function') {
      this.connection.result(label, false, NO_NATIVE);
      return;
    }
    Promise.resolve()
      .then(() => native.cacheDelete(root, path))
      .then((ok: unknown) => {
        this.connection.result(label, !!ok, ok ? '' : 'not deleted');
        this.refresh();
      })
      .catch((e: unknown) => this.connection.result(label, false, formatArg(e)));
  }
}
