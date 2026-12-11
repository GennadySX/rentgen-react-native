import type { Connection } from '../../core/connection';
import { formatArg, toJSON } from '../../utils/serialize';
import type { DatabaseAdapter } from './adapters';

const MAX_ROWS = 1000;

export class DatabaseInspector {
  private readonly connection: Connection;
  private readonly databases = new Map<string, DatabaseAdapter>();

  constructor(connection: Connection) {
    this.connection = connection;
  }

  track(name: string, adapter: DatabaseAdapter): void {
    this.databases.set(name, adapter);
    if (this.connection.open) this.list();
  }

  async list(): Promise<void> {
    const databases = [];
    for (const [name, adapter] of this.databases) {
      let tables: string[] = [];
      let error = '';
      try {
        tables = adapter.tables ? await adapter.tables() : [];
      } catch (e) {
        error = formatArg(e);
      }
      databases.push({ name, kind: adapter.kind, tables, error });
    }
    this.connection.emit({ t: 'db.list', databases });
  }

  async query(name: string, sql: string, id: string): Promise<void> {
    const adapter = this.databases.get(name);
    const started = Date.now();
    if (!adapter) {
      this.connection.emit({ t: 'db.result', id, name, columns: [], rows: [], error: 'Unknown database ' + name, ms: 0 });
      return;
    }
    try {
      const result = await adapter.query(sql);
      const rows = result.rows.slice(0, MAX_ROWS).map((row) => row.map((v) => toJSON(v, 3)));
      this.connection.emit({
        t: 'db.result',
        id,
        name,
        columns: result.columns,
        rows,
        total: result.rows.length,
        truncated: result.rows.length > MAX_ROWS,
        error: '',
        ms: Date.now() - started,
      });
    } catch (e) {
      this.connection.emit({ t: 'db.result', id, name, columns: [], rows: [], error: formatArg(e), ms: Date.now() - started });
    }
  }
}
