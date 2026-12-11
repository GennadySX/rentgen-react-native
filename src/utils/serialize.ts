export function safeStringify(value: unknown, maxDepth = 8, maxLength = 300000): string {
  const seen = new WeakSet<object>();
  const walk = (v: any, depth: number): any => {
    if (v === null || v === undefined) return v === undefined ? null : v;
    const t = typeof v;
    if (t === 'string' || t === 'number' || t === 'boolean') {
      if (t === 'number' && !isFinite(v)) return String(v);
      return v;
    }
    if (t === 'bigint') return String(v) + 'n';
    if (t === 'function') return '[Function ' + (v.name || 'anonymous') + ']';
    if (t === 'symbol') return String(v);
    if (v instanceof Date) return v.toISOString();
    if (v instanceof Error) return { name: v.name, message: v.message, stack: v.stack };
    if (seen.has(v)) return '[Circular]';
    if (depth >= maxDepth) return Array.isArray(v) ? '[Array]' : '[Object]';
    seen.add(v);
    if (Array.isArray(v)) return v.map((item) => walk(item, depth + 1));
    if (typeof Map !== 'undefined' && v instanceof Map) {
      const out: Record<string, unknown> = {};
      v.forEach((val: unknown, key: unknown) => {
        out[String(key)] = walk(val, depth + 1);
      });
      return out;
    }
    if (typeof Set !== 'undefined' && v instanceof Set) {
      const arr: unknown[] = [];
      v.forEach((val: unknown) => arr.push(walk(val, depth + 1)));
      return arr;
    }
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(v)) {
      try {
        out[key] = walk(v[key], depth + 1);
      } catch (e) {
        out[key] = '[Throws]';
      }
    }
    return out;
  };
  let text: string;
  try {
    text = JSON.stringify(walk(value, 0));
  } catch (e) {
    text = '"[Unserializable]"';
  }
  if (text === undefined) text = 'null';
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

export function formatArg(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg instanceof Error) return arg.stack || arg.name + ': ' + arg.message;
  if (arg === undefined) return 'undefined';
  if (typeof arg === 'function') return '[Function ' + ((arg as any).name || 'anonymous') + ']';
  try {
    return JSON.stringify(JSON.parse(safeStringify(arg, 6, 20000)), null, 2);
  } catch (e) {
    return String(arg);
  }
}

export function toJSON(value: unknown, depth: number): unknown {
  try {
    return JSON.parse(safeStringify(value, Math.max(depth, 1), 500000));
  } catch (e) {
    return '[Unserializable]';
  }
}

export function toStrings(any: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (any && typeof any === 'object') {
    for (const key of Object.keys(any as object)) out[key] = String((any as any)[key]);
  }
  return out;
}
