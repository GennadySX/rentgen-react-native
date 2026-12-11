import { toJSON } from './serialize';

export function isContainer(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== 'object') return false;
  if (Array.isArray(v)) return true;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

export type DiffOp = { p: string[]; v?: unknown; o?: unknown; d?: 1 };

export function diffTrees(a: unknown, b: unknown, limit: number, withOld: boolean, valueDepth: number): DiffOp[] | null {
  const ops: DiffOp[] = [];
  let overflow = false;
  const push = (op: DiffOp) => {
    if (ops.length >= limit) {
      overflow = true;
      return;
    }
    ops.push(op);
  };
  const walk = (x: any, y: any, path: string[]) => {
    if (overflow || x === y) return;
    const both = isContainer(x) && isContainer(y) && Array.isArray(x) === Array.isArray(y);
    const sameShape = both && (!Array.isArray(x) || (x as any).length === (y as any).length);
    if (!sameShape || path.length >= 10) {
      const op: DiffOp = { p: path, v: toJSON(y, valueDepth) };
      if (withOld) op.o = toJSON(x, 3);
      push(op);
      return;
    }
    for (const key of Object.keys(y)) {
      if (!(key in x)) {
        push({ p: path.concat(key), v: toJSON(y[key], valueDepth) });
      } else if (x[key] !== y[key]) {
        walk(x[key], y[key], path.concat(key));
      }
      if (overflow) return;
    }
    for (const key of Object.keys(x)) {
      if (!(key in y)) {
        const op: DiffOp = { p: path.concat(key), d: 1 };
        if (withOld) op.o = toJSON(x[key], 3);
        push(op);
      }
    }
  };
  walk(a, b, []);
  return overflow ? null : ops;
}
