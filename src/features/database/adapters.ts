export type QueryResult = { columns: string[]; rows: unknown[][] };

export type DatabaseAdapter = {
  kind: string;
  tables?: () => Promise<string[]> | string[];
  query: (sql: string) => Promise<QueryResult> | QueryResult;
};

function fromObjects(objects: any[]): QueryResult {
  const columns: string[] = [];
  const seen = new Set<string>();
  for (const row of objects) {
    if (!row || typeof row !== 'object') continue;
    for (const key of Object.keys(row)) {
      if (!seen.has(key)) {
        seen.add(key);
        columns.push(key);
      }
    }
  }
  return { columns, rows: objects.map((row) => columns.map((c) => (row && typeof row === 'object' ? row[c] : row))) };
}

async function sqliteTables(run: (sql: string) => Promise<QueryResult>): Promise<string[]> {
  const result = await run("SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name");
  return result.rows.map((r) => String(r[0]));
}

export function expoSQLiteAdapter(db: any): DatabaseAdapter {
  const run = async (sql: string): Promise<QueryResult> => {
    if (/^\s*(select|pragma|with|explain)/i.test(sql)) return fromObjects(await db.getAllAsync(sql));
    const r = await db.runAsync(sql);
    return { columns: ['changes', 'lastInsertRowId'], rows: [[r.changes, r.lastInsertRowId]] };
  };
  return { kind: 'sqlite', query: run, tables: () => sqliteTables(run) };
}

export function opSQLiteAdapter(db: any): DatabaseAdapter {
  const run = async (sql: string): Promise<QueryResult> => {
    const r = await (db.executeAsync ? db.executeAsync(sql) : db.execute(sql));
    const rows = r && (r.rows && Array.isArray(r.rows) ? r.rows : r.rows && r.rows._array ? r.rows._array : []);
    if (rows.length || !r || r.rowsAffected === undefined) return fromObjects(rows);
    return { columns: ['rowsAffected', 'insertId'], rows: [[r.rowsAffected, r.insertId]] };
  };
  return { kind: 'sqlite', query: run, tables: () => sqliteTables(run) };
}

export function watermelonAdapter(database: any): DatabaseAdapter {
  const adapter = database && database.adapter;
  const run = async (sql: string): Promise<QueryResult> => {
    if (adapter && typeof adapter.unsafeQueryRaw === 'function') {
      return fromObjects(await adapter.unsafeQueryRaw(sql));
    }
    if (typeof database.get === 'function') {
      const match = /^\s*select\s+\*\s+from\s+["`]?(\w+)["`]?\s*;?\s*$/i.exec(sql);
      if (match) {
        const records = await database.get(match[1]).query().fetch();
        return fromObjects(records.map((r: any) => r._raw || r));
      }
    }
    throw new Error('This WatermelonDB adapter only supports "SELECT * FROM <table>"');
  };
  const tables = () => {
    const schema = adapter && adapter.schema;
    return schema && schema.tables ? Object.keys(schema.tables) : [];
  };
  return { kind: 'watermelondb', query: run, tables };
}

export function realmAdapter(realm: any): DatabaseAdapter {
  const run = (query: string): QueryResult => {
    const match = /^\s*(\w+)\s*(?:where\s+(.+))?$/i.exec(query.trim());
    if (!match) throw new Error('Realm query format: <ObjectType> [where <RQL filter>]');
    let objects = realm.objects(match[1]);
    if (match[2]) objects = objects.filtered(match[2]);
    const list: any[] = [];
    for (let i = 0; i < Math.min(objects.length, 1000); i++) {
      const o = objects[i];
      list.push(typeof o.toJSON === 'function' ? o.toJSON() : o);
    }
    return fromObjects(list);
  };
  const tables = () => (realm.schema || []).filter((s: any) => !s.embedded).map((s: any) => s.name);
  return { kind: 'realm', query: run, tables };
}
