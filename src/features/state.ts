import { MAX_ACTION_DIFF, MAX_PATCH } from '../constants';
import type { Connection } from '../core/connection';
import type { Store } from '../types';
import { diffTrees } from '../utils/diff';
import type { DiffOp } from '../utils/diff';
import { g } from '../utils/global';
import { formatArg, safeStringify, toJSON } from '../utils/serialize';

type Middleware = (api: { getState: () => unknown }) => (next: (a: any) => any) => (action: any) => any;

const STATE_DEBOUNCE_MS = 250;

export class StateTracker {
  private readonly connection: Connection;
  private readonly getters = new Map<string, () => unknown>();
  private readonly timers = new Map<string, any>();
  private readonly sent = new Map<string, unknown>();
  private readonly immutable = new Set<string>();
  private readonly dispatchers = new Map<string, (action: any) => unknown>();
  private readonly middlewares = new Set<string>();

  constructor(connection: Connection) {
    this.connection = connection;
  }

  set(name: string, value: unknown): void {
    this.getters.set(name, () => value);
    this.immutable.delete(name);
    this.push(name, true);
  }

  trackRedux(store: Store & { dispatch?: (action: any) => any }, name: string): void {
    this.getters.set(name, () => store.getState());
    this.immutable.add(name);
    store.subscribe(() => this.schedule(name));
    if (typeof store.dispatch === 'function') {
      const self = this;
      const original = store.dispatch;
      this.dispatchers.set(name, (action) => (store.dispatch as (a: any) => any)(action));
      store.dispatch = function (this: unknown, action: any) {
        if (self.middlewares.has(name) || typeof action !== 'object' || action === null) {
          return original.apply(this, arguments as any);
        }
        const before = store.getState();
        const started = Date.now();
        const result = original.apply(this, arguments as any);
        self.recordAction(name, action, before, store.getState(), Date.now() - started);
        return result;
      };
    }
    this.push(name, true);
  }

  reduxMiddleware(name: string): Middleware {
    this.middlewares.add(name);
    return (api) => (next) => (action) => {
      if (typeof action !== 'object' || action === null) return next(action);
      const before = api.getState();
      const started = Date.now();
      const result = next(action);
      this.recordAction(name, action, before, api.getState(), Date.now() - started);
      return result;
    };
  }

  trackZustand(name: string, store: Store & { setState?: (partial: any) => void }): void {
    this.getters.set(name, () => store.getState());
    this.immutable.add(name);
    if (typeof store.setState === 'function') {
      const setState = store.setState;
      this.dispatchers.set(name, (partial) => setState(partial));
    }
    store.subscribe((state: unknown, prev: unknown) => {
      this.schedule(name);
      if (prev !== undefined) this.recordAction(name, { type: 'setState' }, prev, state, 0);
    });
    this.push(name, true);
  }

  dispatch(name: string, action: unknown): void {
    const dispatch = this.dispatchers.get(name);
    if (!dispatch) {
      this.connection.result('dispatch', false, 'no dispatch for ' + name);
      return;
    }
    try {
      dispatch(action);
      this.connection.result('dispatch ' + name, true, '');
    } catch (e) {
      this.connection.result('dispatch ' + name, false, formatArg(e));
    }
  }

  resetSent(): void {
    this.sent.clear();
  }

  pushAll(): void {
    this.getters.forEach((_get, name) => this.push(name, true));
  }

  private schedule(name: string): void {
    if (this.timers.has(name)) return;
    this.timers.set(
      name,
      g.setTimeout(() => {
        this.timers.delete(name);
        this.push(name);
      }, STATE_DEBOUNCE_MS),
    );
  }

  private push(name: string, full = false): void {
    const get = this.getters.get(name);
    if (!get || !this.connection.open) return;
    let raw: unknown;
    try {
      raw = get();
    } catch (e) {
      raw = '[Throws] ' + String(e);
    }
    const prev = this.sent.get(name);
    this.sent.set(name, raw);
    if (!full && this.immutable.has(name) && prev !== undefined) {
      if (prev === raw) return;
      const ops = diffTrees(prev, raw, MAX_PATCH, false, 8);
      if (ops) {
        if (ops.length > 0) this.connection.emit({ t: 'state.patch', name, ops });
        return;
      }
    }
    let value: unknown;
    try {
      value = JSON.parse(safeStringify(raw, 12, 2000000));
    } catch (e) {
      value = '[Unserializable]';
    }
    this.connection.emit({ t: 'state', name, value });
  }

  private recordAction(name: string, action: unknown, before: unknown, after: unknown, ms: number): void {
    if (!this.connection.open) return;
    let diff: DiffOp[] | null = null;
    let more = false;
    try {
      diff = diffTrees(before, after, MAX_ACTION_DIFF, true, 4);
      if (!diff) {
        more = true;
        diff = diffTrees(before, after, MAX_ACTION_DIFF * 100, true, 2);
        if (diff) diff = diff.slice(0, MAX_ACTION_DIFF);
      }
    } catch (e) {
      diff = [];
    }
    this.connection.emit({ t: 'redux.action', name, action: toJSON(action, 6), ts: Date.now(), ms, diff: diff || [], more });
  }
}
