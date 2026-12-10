declare const __DEV__: boolean | undefined;
declare const require: (name: string) => any;

const g: any = globalThis as any;

export type RentgenOptions = {
  name?: string;
  host?: string;
  port?: number;
  force?: boolean;
  console?: boolean;
  network?: boolean;
  ignoreUrls?: Array<string | RegExp>;
  maxBodySize?: number;
  errors?: boolean;
};

type Rule = {
  id: string;
  enabled?: boolean;
  method?: string;
  url?: string;
  action: 'mock' | 'breakpoint' | 'delay' | 'fail';
  status?: number;
  headers?: Record<string, string>;
  body?: string;
  delayMs?: number;
  onRequest?: boolean;
  onResponse?: boolean;
  error?: string;
};

type WireRequest = { method: string; url: string; headers: Record<string, string>; body: string };
type WireResponse = { status: number; headers: Record<string, string>; body: string };
type ManagedState = { aborted: boolean; inner: any };
type Store = { getState: () => unknown; subscribe: (fn: (...args: any[]) => void) => unknown };

export type StorageAdapter = {
  all: () => Promise<Record<string, string>> | Record<string, string>;
  set: (key: string, value: string) => Promise<void> | void;
  remove: (key: string) => Promise<void> | void;
};

export type PluginOptions = {
  id: string;
  title?: string;
  icon?: string;
  columns?: string[];
};

export type Plugin = {
  event: (row: Record<string, unknown> | unknown) => void;
  set: (value: unknown) => void;
  clear: () => void;
  action: (name: string, title: string, run: (arg: string) => unknown, options?: { arg?: boolean }) => void;
};

type PluginState = {
  options: PluginOptions;
  actions: Map<string, Command>;
  data: unknown;
  hasData: boolean;
  early: Array<Record<string, unknown>>;
};

type Command = { title: string; arg: boolean; run: (arg: string) => unknown };

const VERSION = '0.4.0';
const MAX_PATCH = 300;
const MAX_ACTION_DIFF = 100;
const METRO_NOISE = ['/symbolicate', '/open-stack-frame', '/open-url', '/hot', '/message?', '/status', 'generate_204', '.bundle?', '/inspector/'];

function rn(): any {
  try {
    return require('react-native');
  } catch (e) {
    return null;
  }
}

function nativeModule(): any {
  const RN = rn();
  return RN && RN.NativeModules ? RN.NativeModules.RentgenNative : null;
}

function detectHost(): string {
  try {
    const RN = rn();
    const sc = RN && RN.NativeModules ? RN.NativeModules.SourceCode : null;
    const constants = sc && typeof sc.getConstants === 'function' ? sc.getConstants() : null;
    const url: string | undefined = (constants && constants.scriptURL) || (sc && sc.scriptURL);
    if (url) {
      const m = /^https?:\/\/([^:/]+)/.exec(url);
      if (m && m[1]) return m[1];
    }
  } catch (e) {
  }
  return 'localhost';
}

function safeStringify(value: unknown, maxDepth = 8, maxLength = 300000): string {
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

function formatArg(arg: unknown): string {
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

function isContainer(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== 'object') return false;
  if (Array.isArray(v)) return true;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function toJSON(value: unknown, depth: number): unknown {
  try {
    return JSON.parse(safeStringify(value, Math.max(depth, 1), 500000));
  } catch (e) {
    return '[Unserializable]';
  }
}

type DiffOp = { p: string[]; v?: unknown; o?: unknown; d?: 1 };

function diffTrees(a: unknown, b: unknown, limit: number, withOld: boolean, valueDepth: number): DiffOp[] | null {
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => g.setTimeout(resolve, ms));
}

function urlMatches(pattern: string | undefined, url: string): boolean {
  if (!pattern) return true;
  if (pattern.length > 2 && pattern[0] === '/' && pattern.lastIndexOf('/') > 0) {
    const end = pattern.lastIndexOf('/');
    const flags = pattern.slice(end + 1);
    if (/^[imsu]*$/.test(flags)) {
      try {
        return new RegExp(pattern.slice(1, end), flags).test(url);
      } catch (e) {
      }
    }
  }
  if (pattern.indexOf('*') !== -1) {
    const re = pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
    try {
      return new RegExp(re).test(url);
    } catch (e) {
      return false;
    }
  }
  return url.indexOf(pattern) !== -1;
}

function lookup(headers: Record<string, string>, name: string): string {
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) return headers[key];
  }
  return '';
}

function toStrings(any: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (any && typeof any === 'object') {
    for (const key of Object.keys(any as object)) out[key] = String((any as any)[key]);
  }
  return out;
}

function fire(xhr: any, type: string): void {
  let event: any;
  try {
    event = typeof g.Event === 'function' ? new g.Event(type) : { type };
  } catch (e) {
    event = { type };
  }
  if (typeof xhr.dispatchEvent === 'function') {
    try {
      xhr.dispatchEvent(event);
      return;
    } catch (e) {
    }
  }
  const handler = xhr['on' + type];
  if (typeof handler === 'function') {
    try {
      handler.call(xhr, event);
    } catch (e) {
    }
  }
}

function setOwn(target: any, key: string, value: unknown): void {
  try {
    Object.defineProperty(target, key, { value, configurable: true, writable: true, enumerable: true });
  } catch (e) {
  }
}

class RentgenClient {
  private options: Required<Pick<RentgenOptions, 'port' | 'maxBodySize'>> & RentgenOptions = {
    port: 9797,
    maxBodySize: 300000,
  };
  private socket: any = null;
  private open = false;
  private started = false;
  private queue: string[] = [];
  private retryTimer: any = null;
  private counter = 0;
  private commands = new Map<string, Command>();
  private states = new Map<string, () => unknown>();
  private stateTimers = new Map<string, any>();
  private storages = new Map<string, StorageAdapter>();
  private sentStates = new Map<string, unknown>();
  private immutable = new Set<string>();
  private dispatchers = new Map<string, (action: any) => unknown>();
  private reduxMiddlewares = new Set<string>();
  private rules: Rule[] = [];
  private pendingBreaks = new Map<string, (answer: any) => void>();
  private perfStop: (() => void) | null = null;
  private plugins = new Map<string, PluginState>();
  private perfFrames = 0;
  private perfLag = 0;
  private perfCommits = 0;
  private perfRenderMs = 0;
  private perfRenders = new Map<string, { count: number; ms: number }>();

  connect(options: RentgenOptions = {}): this {
    const dev = typeof __DEV__ !== 'undefined' && !!__DEV__;
    if (!dev && !options.force) return this;
    if (this.started) return this;
    this.started = true;
    this.options = { ...this.options, ...options };

    if (this.options.console !== false) this.hookConsole();
    if (this.options.network !== false) this.hookNetwork();
    if (this.options.errors !== false) this.hookErrors();
    this.registerBuiltins();
    this.openSocket();
    return this;
  }

  log(...args: unknown[]): void {
    this.emit({ t: 'log', level: 'log', msg: args.map(formatArg).join(' '), ts: Date.now() });
  }

  state(name: string, value: unknown): void {
    this.states.set(name, () => value);
    this.immutable.delete(name);
    this.pushState(name, true);
  }

  trackRedux(store: Store & { dispatch?: (action: any) => any }, name = 'redux'): void {
    this.states.set(name, () => store.getState());
    this.immutable.add(name);
    store.subscribe(() => this.scheduleState(name));
    if (typeof store.dispatch === 'function') {
      const self = this;
      const original = store.dispatch;
      this.dispatchers.set(name, (action) => (store.dispatch as (a: any) => any)(action));
      store.dispatch = function (this: unknown, action: any) {
        if (self.reduxMiddlewares.has(name) || typeof action !== 'object' || action === null) {
          return original.apply(this, arguments as any);
        }
        const before = store.getState();
        const started = Date.now();
        const result = original.apply(this, arguments as any);
        self.recordAction(name, action, before, store.getState(), Date.now() - started);
        return result;
      };
    }
    this.pushState(name, true);
  }

  reduxMiddleware(name = 'redux'): (api: { getState: () => unknown }) => (next: (a: any) => any) => (action: any) => any {
    this.reduxMiddlewares.add(name);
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
    this.states.set(name, () => store.getState());
    this.immutable.add(name);
    if (typeof store.setState === 'function') {
      const setState = store.setState;
      this.dispatchers.set(name, (partial) => setState(partial));
    }
    store.subscribe((state: unknown, prev: unknown) => {
      this.scheduleState(name);
      if (prev !== undefined) this.recordAction(name, { type: 'setState' }, prev, state, 0);
    });
    this.pushState(name, true);
  }

  trackAsyncStorage(asyncStorage: any, name = 'AsyncStorage'): void {
    this.trackStorage(name, {
      all: async () => {
        const keys: string[] = await asyncStorage.getAllKeys();
        const pairs: Array<[string, string | null]> = await asyncStorage.multiGet(keys);
        const out: Record<string, string> = {};
        for (const [key, value] of pairs) out[key] = value === null ? 'null' : value;
        return out;
      },
      set: (key, value) => asyncStorage.setItem(key, value),
      remove: (key) => asyncStorage.removeItem(key),
    });
  }

  trackMMKV(mmkv: any, name = 'MMKV'): void {
    this.trackStorage(name, {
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
    });
    if (typeof mmkv.addOnValueChangedListener === 'function') {
      mmkv.addOnValueChangedListener(() => this.scheduleStorage(name));
    }
  }

  trackStorage(name: string, adapter: StorageAdapter): void {
    this.storages.set(name, adapter);
    this.pushStorage(name);
  }

  plugin(options: PluginOptions): Plugin {
    const id = String(options.id);
    let state = this.plugins.get(id);
    if (!state) {
      state = { options: { ...options, id }, actions: new Map(), data: undefined, hasData: false, early: [] };
      this.plugins.set(id, state);
    } else {
      state.options = { ...state.options, ...options, id };
    }
    const current = state;
    this.sendPlugin(current);
    return {
      event: (row) => {
        let value: unknown;
        try {
          value = toJSON(row, 6);
        } catch (e) {
          value = String(row);
        }
        const message = { t: 'plugin.event', id, row: value, ts: Date.now() };
        if (this.started) {
          this.emit(message);
        } else if (current.early.length < 200) {
          current.early.push(message);
        }
      },
      set: (value) => {
        current.data = value;
        current.hasData = true;
        if (this.open) this.emit({ t: 'plugin.data', id, value: toJSON(value, 12) });
      },
      clear: () => this.emit({ t: 'plugin.clear', id }),
      action: (name, title, run, actionOptions = {}) => {
        current.actions.set(String(name), { title, arg: !!actionOptions.arg, run });
        this.sendPlugin(current);
      },
    };
  }

  private sendPlugin(state: PluginState): void {
    if (!this.open) return;
    const actions: Array<Record<string, unknown>> = [];
    state.actions.forEach((command, name) => actions.push({ name, title: command.title, arg: command.arg }));
    this.emit({
      t: 'plugin',
      id: state.options.id,
      title: state.options.title || state.options.id,
      icon: state.options.icon || '',
      columns: state.options.columns || [],
      actions,
    });
    if (state.hasData) this.emit({ t: 'plugin.data', id: state.options.id, value: toJSON(state.data, 12) });
    const early = state.early;
    state.early = [];
    for (const message of early) this.emit(message);
  }

  private runPluginAction(id: string, name: string, arg: string): void {
    const state = this.plugins.get(id);
    const command = state ? state.actions.get(name) : undefined;
    const label = id + '.' + name;
    if (!command) {
      this.result(label, false, 'unknown action');
      return;
    }
    try {
      Promise.resolve(command.run(arg))
        .then((value) => this.result(label, true, value === undefined ? '' : formatArg(value)))
        .catch((e) => this.result(label, false, formatArg(e)));
    } catch (e) {
      this.result(label, false, formatArg(e));
    }
  }

  command(name: string, title: string, run: (arg: string) => unknown, options: { arg?: boolean } = {}): void {
    this.commands.set(name, { title, arg: !!options.arg, run });
    this.sendCommands();
  }

  private openSocket(): void {
    const WS = g.WebSocket;
    if (!WS) return;
    const host = this.options.host || detectHost();
    let socket: any;
    try {
      socket = new WS('ws://' + host + ':' + this.options.port);
    } catch (e) {
      this.scheduleRetry();
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      this.open = true;
      this.sentStates.clear();
      this.sendRaw(JSON.stringify(this.hello()));
      this.sendCommands();
      this.plugins.forEach((state) => this.sendPlugin(state));
      const pending = this.queue;
      this.queue = [];
      for (const item of pending) this.sendRaw(item);
      this.states.forEach((_get, name) => this.pushState(name, true));
      this.storages.forEach((_adapter, name) => this.pushStorage(name));
    };
    socket.onmessage = (event: any) => {
      try {
        this.handle(JSON.parse(String(event.data)));
      } catch (e) {
      }
    };
    socket.onclose = () => {
      this.open = false;
      this.socket = null;
      const waiting = Array.from(this.pendingBreaks.values());
      this.pendingBreaks.clear();
      for (const resume of waiting) resume({});
      this.stopPerf();
      this.scheduleRetry();
    };
    socket.onerror = () => {
    };
  }

  private scheduleRetry(): void {
    if (this.retryTimer) return;
    this.retryTimer = g.setTimeout(() => {
      this.retryTimer = null;
      this.openSocket();
    }, 2500);
  }

  private hello(): Record<string, unknown> {
    const RN = rn();
    const platform = RN && RN.Platform ? RN.Platform : null;
    const constants = platform && platform.constants ? platform.constants : {};
    const v = constants.reactNativeVersion;
    return {
      t: 'hello',
      client: VERSION,
      app: this.options.name || 'React Native',
      platform: platform ? platform.OS : '',
      os: platform ? String(platform.Version) : '',
      device: constants.Model || constants.Brand || (platform && platform.OS === 'ios' ? (constants.interfaceIdiom === 'pad' ? 'iPad' : 'iPhone') : ''),
      rn: v ? v.major + '.' + v.minor + '.' + v.patch : '',
    };
  }

  private sendRaw(text: string): void {
    try {
      this.socket.send(text);
    } catch (e) {
    }
  }

  private emit(message: Record<string, unknown>): void {
    if (!this.started) return;
    let text: string;
    try {
      text = JSON.stringify(message);
    } catch (e) {
      return;
    }
    if (this.open && this.socket) {
      this.sendRaw(text);
    } else {
      this.queue.push(text);
      if (this.queue.length > 500) this.queue.splice(0, this.queue.length - 500);
    }
  }

  private handle(message: any): void {
    switch (message && message.t) {
      case 'run':
        this.runCommand(String(message.name), message.arg === undefined ? '' : String(message.arg));
        break;
      case 'state.refresh':
        this.states.forEach((_get, name) => this.pushState(name, true));
        break;
      case 'rules':
        this.rules = Array.isArray(message.list) ? message.list : [];
        break;
      case 'bp.resume': {
        const key = String(message.id) + ':' + String(message.phase);
        const resume = this.pendingBreaks.get(key);
        if (resume) {
          this.pendingBreaks.delete(key);
          resume(message);
        }
        break;
      }
      case 'plugin.run':
        this.runPluginAction(String(message.id), String(message.name), message.arg === undefined ? '' : String(message.arg));
        break;
      case 'perf.start':
        this.startPerf();
        break;
      case 'perf.stop':
        this.stopPerf();
        break;
      case 'net.repeat':
        this.repeat(message);
        break;
      case 'dispatch': {
        const name = String(message.name);
        const dispatch = this.dispatchers.get(name);
        if (!dispatch) {
          this.result('dispatch', false, 'no dispatch for ' + name);
          break;
        }
        try {
          dispatch(message.action);
          this.result('dispatch ' + name, true, '');
        } catch (e) {
          this.result('dispatch ' + name, false, formatArg(e));
        }
        break;
      }
      case 'storage.refresh':
        this.storages.forEach((_adapter, name) => this.pushStorage(name));
        break;
      case 'storage.set': {
        const adapter = this.storages.get(String(message.name));
        if (adapter) {
          Promise.resolve(adapter.set(String(message.key), String(message.value)))
            .then(() => this.pushStorage(String(message.name)))
            .catch((e) => this.result('storage.set', false, String(e)));
        }
        break;
      }
      case 'storage.remove': {
        const adapter = this.storages.get(String(message.name));
        if (adapter) {
          Promise.resolve(adapter.remove(String(message.key)))
            .then(() => this.pushStorage(String(message.name)))
            .catch((e) => this.result('storage.remove', false, String(e)));
        }
        break;
      }
      default:
        break;
    }
  }

  private registerBuiltins(): void {
    this.commands.set('rentgen.reload', {
      title: 'Reload',
      arg: false,
      run: () => {
        const RN = rn();
        RN.DevSettings.reload();
      },
    });
    this.commands.set('rentgen.devMenu', {
      title: 'Dev menu',
      arg: false,
      run: () => {
        const RN = rn();
        const menu = RN.NativeModules ? RN.NativeModules.DevMenu : null;
        if (menu && typeof menu.show === 'function') menu.show();
        else throw new Error('Dev menu is not available');
      },
    });
    this.commands.set('rentgen.openURL', {
      title: 'Open URL',
      arg: true,
      run: (arg) => rn().Linking.openURL(arg),
    });
  }

  private sendCommands(): void {
    const list: Array<Record<string, unknown>> = [];
    this.commands.forEach((command, name) => list.push({ name, title: command.title, arg: command.arg }));
    this.emit({ t: 'commands', list });
  }

  private runCommand(name: string, arg: string): void {
    const command = this.commands.get(name);
    if (!command) {
      this.result(name, false, 'unknown command');
      return;
    }
    try {
      Promise.resolve(command.run(arg))
        .then((value) => this.result(name, true, value === undefined ? '' : formatArg(value)))
        .catch((e) => this.result(name, false, formatArg(e)));
    } catch (e) {
      this.result(name, false, formatArg(e));
    }
  }

  private result(name: string, ok: boolean, msg: string): void {
    this.emit({ t: 'result', name, ok, msg });
  }

  private scheduleState(name: string): void {
    if (this.stateTimers.has(name)) return;
    this.stateTimers.set(
      name,
      g.setTimeout(() => {
        this.stateTimers.delete(name);
        this.pushState(name);
      }, 250),
    );
  }

  private pushState(name: string, full = false): void {
    const get = this.states.get(name);
    if (!get || !this.open) return;
    let raw: unknown;
    try {
      raw = get();
    } catch (e) {
      raw = '[Throws] ' + String(e);
    }
    const prev = this.sentStates.get(name);
    this.sentStates.set(name, raw);
    if (!full && this.immutable.has(name) && prev !== undefined) {
      if (prev === raw) return;
      const ops = diffTrees(prev, raw, MAX_PATCH, false, 8);
      if (ops) {
        if (ops.length > 0) this.emit({ t: 'state.patch', name, ops });
        return;
      }
    }
    let value: unknown;
    try {
      value = JSON.parse(safeStringify(raw, 12, 2000000));
    } catch (e) {
      value = '[Unserializable]';
    }
    this.emit({ t: 'state', name, value });
  }

  private recordAction(name: string, action: unknown, before: unknown, after: unknown, ms: number): void {
    if (!this.open) return;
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
    this.emit({ t: 'redux.action', name, action: toJSON(action, 6), ts: Date.now(), ms, diff: diff || [], more });
  }

  private hookErrors(): void {
    const utils = g.ErrorUtils;
    if (utils && typeof utils.getGlobalHandler === 'function' && typeof utils.setGlobalHandler === 'function') {
      const previous = utils.getGlobalHandler();
      utils.setGlobalHandler((error: unknown, isFatal?: boolean) => {
        try {
          this.reportError(error, isFatal ? 'fatal' : 'error');
        } catch (e) {
        }
        if (typeof previous === 'function') previous(error, isFatal);
      });
    }
    const hermes = g.HermesInternal;
    if (hermes && typeof hermes.enablePromiseRejectionTracker === 'function'
      && (typeof hermes.hasPromise !== 'function' || hermes.hasPromise())) {
      hermes.enablePromiseRejectionTracker({
        allRejections: true,
        onUnhandled: (id: number, rejection: unknown) => {
          this.reportError(rejection, 'promise');
          const text = rejection instanceof Error ? rejection.message : formatArg(rejection);
          const console: any = g.console;
          if (console && typeof console.warn === 'function') {
            console.warn('Possible unhandled promise rejection (id: ' + id + '):\n' + text);
          }
        },
        onHandled: () => {},
      });
    }
  }

  private startPerf(): void {
    if (this.perfStop) return;
    let running = true;
    const raf = g.requestAnimationFrame;
    const frame = () => {
      if (!running) return;
      this.perfFrames++;
      raf(frame);
    };
    if (typeof raf === 'function') raf(frame);
    let expected = Date.now() + 50;
    const lagTimer = g.setInterval(() => {
      const now = Date.now();
      const lag = now - expected;
      if (lag > this.perfLag) this.perfLag = lag;
      expected = now + 50;
    }, 50);
    const unhookReact = this.hookReact();
    const native = nativeModule();
    if (native && typeof native.start === 'function') native.start();
    this.resetPerf();
    let last = Date.now();
    const timer = g.setInterval(() => {
      const now = Date.now();
      const seconds = Math.max((now - last) / 1000, 0.001);
      last = now;
      const message: Record<string, unknown> = {
        t: 'perf',
        ts: now,
        jsFps: Math.round(this.perfFrames / seconds),
        jsLag: Math.max(0, Math.round(this.perfLag)),
        commits: this.perfCommits,
        renderMs: Math.round(this.perfRenderMs * 10) / 10,
      };
      try {
        const hermes = g.HermesInternal;
        const stats = hermes && typeof hermes.getInstrumentedStats === 'function' ? hermes.getInstrumentedStats() : null;
        if (stats) {
          message.heapUsed = stats.js_allocatedBytes;
          message.heapSize = stats.js_heapSize;
          message.gcs = stats.js_numGCs;
        }
      } catch (e) {
      }
      const renders: Array<{ name: string; count: number; ms: number }> = [];
      this.perfRenders.forEach((value, name) => renders.push({ name, count: value.count, ms: Math.round(value.ms * 10) / 10 }));
      renders.sort((a, b) => b.count - a.count);
      message.renders = renders.slice(0, 30);
      this.resetPerf();
      if (native && typeof native.sample === 'function') {
        let sent = false;
        const send = (data: unknown) => {
          if (sent) return;
          sent = true;
          if (data && typeof data === 'object') message.native = data;
          this.emit(message);
        };
        g.setTimeout(() => send(null), 500);
        Promise.resolve()
          .then(() => native.sample())
          .then(send, () => send(null));
      } else {
        this.emit(message);
      }
    }, 1000);
    this.perfStop = () => {
      running = false;
      g.clearInterval(lagTimer);
      g.clearInterval(timer);
      unhookReact();
      if (native && typeof native.stop === 'function') native.stop();
    };
  }

  private stopPerf(): void {
    if (!this.perfStop) return;
    this.perfStop();
    this.perfStop = null;
  }

  private resetPerf(): void {
    this.perfFrames = 0;
    this.perfLag = 0;
    this.perfCommits = 0;
    this.perfRenderMs = 0;
    this.perfRenders.clear();
  }

  private hookReact(): () => void {
    const hook = g.__REACT_DEVTOOLS_GLOBAL_HOOK__;
    if (!hook) return () => {};
    const self = this;
    const original = hook.onCommitFiberRoot;
    const wrapped = function (this: unknown, _id: unknown, root: any) {
      try {
        self.onCommit(root);
      } catch (e) {
      }
      if (typeof original === 'function') return original.apply(this, arguments as any);
      return undefined;
    };
    hook.onCommitFiberRoot = wrapped;
    return () => {
      if (hook.onCommitFiberRoot === wrapped) hook.onCommitFiberRoot = original;
    };
  }

  private onCommit(root: any): void {
    this.perfCommits++;
    const current = root && root.current;
    if (!current) return;
    if (typeof current.actualDuration === 'number') this.perfRenderMs += current.actualDuration;
    const stack: any[] = [current];
    let visited = 0;
    while (stack.length > 0 && visited < 20000) {
      const fiber = stack.pop();
      visited++;
      const prev = fiber.alternate;
      const tag = fiber.tag;
      if (tag === 0 || tag === 1 || tag === 11 || tag === 14 || tag === 15) {
        const flags = typeof fiber.flags === 'number' ? fiber.flags : fiber.effectTag;
        if (!prev || (flags & 1) === 1) {
          const name = componentName(fiber.type);
          if (name) {
            const stat = this.perfRenders.get(name) || { count: 0, ms: 0 };
            stat.count++;
            if (typeof fiber.selfBaseDuration === 'number') stat.ms += fiber.selfBaseDuration;
            this.perfRenders.set(name, stat);
          }
        }
      }
      if (prev && prev.child === fiber.child) continue;
      for (let child = fiber.child; child; child = child.sibling) stack.push(child);
    }
  }

  private reportError(error: unknown, kind: string): void {
    const e: any = error;
    const isError = e && typeof e === 'object' && ('message' in e || 'stack' in e);
    this.emit({
      t: 'error',
      kind,
      name: isError ? String(e.name || 'Error') : 'Error',
      msg: isError ? String(e.message || '') : formatArg(error),
      stack: isError ? String(e.stack || '') : '',
      ts: Date.now(),
    });
  }

  private scheduleStorage(name: string): void {
    const key = 'storage:' + name;
    if (this.stateTimers.has(key)) return;
    this.stateTimers.set(
      key,
      g.setTimeout(() => {
        this.stateTimers.delete(key);
        this.pushStorage(name);
      }, 400),
    );
  }

  private pushStorage(name: string): void {
    const adapter = this.storages.get(name);
    if (!adapter || !this.open) return;
    Promise.resolve()
      .then(() => adapter.all())
      .then((items) => this.emit({ t: 'storage', name, items }))
      .catch((e) => this.result('storage', false, String(e)));
  }

  private hookConsole(): void {
    const levels = ['log', 'info', 'warn', 'error', 'debug'] as const;
    const target: any = g.console;
    if (!target) return;
    for (const level of levels) {
      const original = target[level];
      if (typeof original !== 'function') continue;
      target[level] = (...args: unknown[]) => {
        try {
          this.emit({ t: 'log', level, msg: args.map(formatArg).join(' '), ts: Date.now() });
        } catch (e) {
        }
        return original.apply(target, args);
      };
    }
  }

  private ignored(url: string): boolean {
    const port = ':' + this.options.port;
    if (url.indexOf(port) !== -1 && url.indexOf('ws') === 0) return true;
    for (const noise of METRO_NOISE) {
      if (url.indexOf(noise) !== -1) return true;
    }
    for (const rule of this.options.ignoreUrls || []) {
      if (typeof rule === 'string' ? url.indexOf(rule) !== -1 : rule.test(url)) return true;
    }
    return false;
  }

  private clip(text: string): string {
    const max = this.options.maxBodySize;
    return text.length > max ? text.slice(0, max) + '\n… [' + (text.length - max) + ' more]' : text;
  }

  private bodyToString(body: unknown): string {
    if (body === null || body === undefined) return '';
    if (typeof body === 'string') return this.clip(body);
    const anyBody: any = body;
    if (typeof g.FormData !== 'undefined' && anyBody instanceof g.FormData) {
      try {
        const parts: any[] = typeof anyBody.getParts === 'function' ? anyBody.getParts() : [];
        return this.clip(
          parts
            .map((p) => (p.fieldName || p.name || '?') + '=' + (p.string !== undefined ? p.string : '[file ' + (p.uri || p.name || '') + ']'))
            .join('\n'),
        );
      } catch (e) {
        return '[FormData]';
      }
    }
    if (typeof g.URLSearchParams !== 'undefined' && anyBody instanceof g.URLSearchParams) return this.clip(String(anyBody));
    if (typeof g.Blob !== 'undefined' && anyBody instanceof g.Blob) return '[Blob ' + anyBody.size + ' bytes]';
    if (typeof ArrayBuffer !== 'undefined' && (anyBody instanceof ArrayBuffer || ArrayBuffer.isView(anyBody))) {
      return '[Binary ' + anyBody.byteLength + ' bytes]';
    }
    return this.clip(safeStringify(body, 6, this.options.maxBodySize));
  }

  private matchRule(method: string, url: string): Rule | null {
    for (const rule of this.rules) {
      if (rule.enabled === false) continue;
      if (rule.method && rule.method !== '*' && rule.method.toUpperCase() !== method.toUpperCase()) continue;
      if (!urlMatches(rule.url, url)) continue;
      return rule;
    }
    return null;
  }

  private hookNetwork(): void {
    const XHR = g.XMLHttpRequest;
    if (!XHR || !XHR.prototype || XHR.prototype.__rentgen) return;
    const self = this;
    const proto = XHR.prototype;
    const originalOpen = proto.open;
    const originalSend = proto.send;
    const originalSetHeader = proto.setRequestHeader;
    const originalAbort = proto.abort;
    proto.__rentgen = true;

    proto.open = function (this: any, method: string, url: string) {
      if (!this.__rgSkip) {
        this.__rg = { id: String(++self.counter), method: String(method || 'GET').toUpperCase(), url: String(url), headers: {} };
      }
      return originalOpen.apply(this, arguments as any);
    };

    proto.setRequestHeader = function (this: any, name: string, value: string) {
      if (this.__rg) this.__rg.headers[name] = String(value);
      return originalSetHeader.apply(this, arguments as any);
    };

    proto.abort = function (this: any) {
      const managed: ManagedState | undefined = this.__rgManaged;
      if (managed && !managed.aborted) {
        managed.aborted = true;
        if (managed.inner) {
          try {
            managed.inner.abort();
          } catch (e) {
          }
        }
        const result = originalAbort.apply(this, arguments as any);
        setOwn(this, 'readyState', 4);
        setOwn(this, 'status', 0);
        fire(this, 'readystatechange');
        fire(this, 'abort');
        fire(this, 'loadend');
        return result;
      }
      return originalAbort.apply(this, arguments as any);
    };

    proto.send = function (this: any, body: unknown) {
      const info = this.__rg;
      if (!this.__rgSkip && info && !self.ignored(info.url)) {
        const rule = self.matchRule(info.method, info.url);
        if (rule) {
          self.managed(this, info, body, rule);
          return undefined;
        }
        const xhr = this;
        const started = Date.now();
        let failure = '';
        self.emit({
          t: 'net.start',
          id: info.id,
          method: info.method,
          url: info.url,
          headers: info.headers,
          body: self.bodyToString(body),
          ts: started,
        });
        const finish = (text: string, size: number) => {
          self.emit({
            t: 'net.end',
            id: info.id,
            status: xhr.status || 0,
            headers: parseHeaders(xhr),
            body: text,
            ms: Date.now() - started,
            size,
            error: failure,
          });
        };
        try {
          xhr.addEventListener('error', () => {
            failure = 'Network request failed';
          });
          xhr.addEventListener('timeout', () => {
            failure = 'Timeout';
          });
          xhr.addEventListener('abort', () => {
            failure = 'Aborted';
          });
          xhr.addEventListener('loadend', () => {
            try {
              self.readResponse(xhr, finish, false);
            } catch (e) {
              finish('', 0);
            }
          });
        } catch (e) {
        }
      }
      return originalSend.apply(this, arguments as any);
    };
  }

  private async managed(xhr: any, info: any, rawBody: unknown, rule: Rule): Promise<void> {
    const state: ManagedState = { aborted: false, inner: null };
    xhr.__rgManaged = state;
    const id: string = info.id;
    const started = Date.now();
    let request: WireRequest = { method: info.method, url: info.url, headers: { ...info.headers }, body: this.bodyToString(rawBody) };
    let sendBody: unknown = rawBody;
    this.emit({ t: 'net.start', id, method: request.method, url: request.url, headers: request.headers, body: request.body, ts: started, action: rule.action, rule: rule.id });
    const end = (response: WireResponse | null, error: string) => {
      this.emit({
        t: 'net.end',
        id,
        status: response ? response.status : 0,
        headers: response ? response.headers : {},
        body: response ? this.clip(response.body) : '',
        ms: Date.now() - started,
        size: response ? response.body.length : 0,
        error,
      });
    };
    const failWith = (message: string, kind: string) => {
      end(null, message);
      this.failXHR(xhr, kind);
    };
    try {
      if (rule.action === 'breakpoint' && rule.onRequest !== false) {
        const answer = await this.pause(id, 'request', { request });
        if (state.aborted) return;
        if (answer.abort) {
          failWith('Aborted in Rentgen', 'abort');
          return;
        }
        if (answer.request) {
          const r = answer.request;
          const body = typeof r.body === 'string' ? r.body : request.body;
          if (body !== request.body) sendBody = body;
          request = {
            method: String(r.method || request.method).toUpperCase(),
            url: String(r.url || request.url),
            headers: r.headers ? toStrings(r.headers) : request.headers,
            body,
          };
          this.emit({ t: 'net.update', id, method: request.method, url: request.url, headers: request.headers, body: request.body });
        }
      }
      if (rule.delayMs && rule.delayMs > 0) await sleep(rule.delayMs);
      if (state.aborted) return;
      if (rule.action === 'fail') {
        failWith(rule.error || 'Network request failed', 'error');
        return;
      }
      let response: WireResponse;
      let raw: unknown;
      if (rule.action === 'mock') {
        response = {
          status: rule.status || 200,
          headers: rule.headers || { 'Content-Type': 'application/json' },
          body: rule.body || '',
        };
      } else {
        const result = await this.perform(xhr, request, sendBody, state);
        if (state.aborted) return;
        if (!result.response) {
          failWith(result.error || 'Network request failed', result.kind || 'error');
          return;
        }
        response = result.response;
        raw = result.raw;
      }
      if (rule.action === 'breakpoint' && rule.onResponse) {
        const answer = await this.pause(id, 'response', { request, response });
        if (state.aborted) return;
        if (answer.abort) {
          failWith('Aborted in Rentgen', 'abort');
          return;
        }
        if (answer.response) {
          const r = answer.response;
          const body = typeof r.body === 'string' ? r.body : response.body;
          if (body !== response.body) raw = undefined;
          response = {
            status: Number(r.status) || response.status,
            headers: r.headers ? toStrings(r.headers) : response.headers,
            body,
          };
        }
      }
      end(response, '');
      this.fulfilXHR(xhr, request.url, response, raw);
    } catch (e) {
      failWith(String(e), 'error');
    }
  }

  private pause(id: string, phase: string, payload: Record<string, unknown>): Promise<any> {
    return new Promise((resolve) => {
      if (!this.open) {
        resolve({});
        return;
      }
      this.pendingBreaks.set(id + ':' + phase, resolve);
      this.emit({ t: 'bp.hit', id, phase, ...payload });
    });
  }

  private perform(app: any, request: WireRequest, body: unknown, state: ManagedState): Promise<{ response?: WireResponse; raw?: unknown; error?: string; kind?: string }> {
    return new Promise((resolve) => {
      const x = new g.XMLHttpRequest();
      x.__rgSkip = true;
      state.inner = x;
      let failure = '';
      let kind = 'error';
      try {
        x.open(request.method, request.url, true);
        for (const key of Object.keys(request.headers)) x.setRequestHeader(key, request.headers[key]);
        x.responseType = app.responseType || '';
        if (app.timeout) x.timeout = app.timeout;
        if (app.withCredentials) x.withCredentials = true;
        x.addEventListener('error', () => {
          failure = 'Network request failed';
        });
        x.addEventListener('timeout', () => {
          failure = 'Timeout';
          kind = 'timeout';
        });
        x.addEventListener('abort', () => {
          failure = 'Aborted';
          kind = 'abort';
        });
        x.addEventListener('loadend', () => {
          if (failure) {
            resolve({ error: failure, kind });
            return;
          }
          const headers = parseHeaders(x);
          try {
            this.readResponse(x, (text) => resolve({ response: { status: x.status, headers, body: text }, raw: x.response }), true);
          } catch (e) {
            resolve({ response: { status: x.status, headers, body: '' }, raw: x.response });
          }
        });
        x.send(body === undefined ? null : body);
      } catch (e) {
        resolve({ error: String(e) });
      }
    });
  }

  private fulfilXHR(xhr: any, url: string, response: WireResponse, raw: unknown): void {
    const type: string = xhr.responseType || '';
    let value: unknown = response.body;
    if (raw !== undefined && raw !== null) {
      value = raw;
    } else if (type === 'json') {
      try {
        value = JSON.parse(response.body);
      } catch (e) {
        value = null;
      }
    } else if (type === 'blob') {
      try {
        value = new g.Blob([response.body], { type: lookup(response.headers, 'content-type'), lastModified: Date.now() });
      } catch (e) {
        value = response.body;
      }
    } else if (type === 'arraybuffer' && typeof g.TextEncoder === 'function') {
      value = new g.TextEncoder().encode(response.body).buffer;
    }
    const lines = Object.keys(response.headers).map((key) => key + ': ' + response.headers[key]).join('\r\n');
    setOwn(xhr, 'readyState', 4);
    setOwn(xhr, 'status', response.status);
    setOwn(xhr, 'statusText', '');
    setOwn(xhr, 'responseURL', url);
    setOwn(xhr, 'response', value);
    if (type === '' || type === 'text') setOwn(xhr, 'responseText', response.body);
    setOwn(xhr, 'getAllResponseHeaders', () => lines);
    setOwn(xhr, 'getResponseHeader', (name: string) => lookup(response.headers, name) || null);
    fire(xhr, 'readystatechange');
    fire(xhr, 'load');
    fire(xhr, 'loadend');
  }

  private failXHR(xhr: any, kind: string): void {
    setOwn(xhr, 'readyState', 4);
    setOwn(xhr, 'status', 0);
    fire(xhr, 'readystatechange');
    fire(xhr, kind);
    fire(xhr, 'loadend');
  }

  private repeat(message: any): void {
    const doFetch = g.fetch;
    if (typeof doFetch !== 'function') return;
    const method = String(message.method || 'GET').toUpperCase();
    const body = method === 'GET' || method === 'HEAD' || !message.body ? undefined : String(message.body);
    Promise.resolve()
      .then(() => doFetch(String(message.url), { method, headers: toStrings(message.headers), body }))
      .catch(() => {
      });
  }

  private readResponse(xhr: any, finish: (text: string, size: number) => void, full: boolean): void {
    const clip = (text: string) => (full ? text : this.clip(text));
    const type: string = xhr.responseType || '';
    if (type === '' || type === 'text') {
      const text: string = xhr.responseText || '';
      finish(clip(text), text.length);
      return;
    }
    if (type === 'json') {
      const text = xhr.response === null || xhr.response === undefined ? '' : safeStringify(xhr.response, 30, 5000000);
      finish(clip(text), text.length);
      return;
    }
    if (type === 'blob' && xhr.response && typeof g.FileReader !== 'undefined') {
      const blob = xhr.response;
      const size: number = blob.size || 0;
      const contentType = String(blob.type || headerValue(xhr, 'content-type') || '').toLowerCase();
      const textual = contentType === '' || /json|text|xml|javascript|html|urlencoded|graphql/.test(contentType);
      if (!textual || size > 5000000) {
        finish('[' + (contentType || 'binary') + ', ' + size + ' bytes]', size);
        return;
      }
      const reader = new g.FileReader();
      reader.onload = () => finish(clip(String(reader.result || '')), size);
      reader.onerror = () => finish('[unreadable body]', size);
      reader.readAsText(blob);
      return;
    }
    const length = xhr.response && xhr.response.byteLength ? xhr.response.byteLength : 0;
    finish('[' + type + ', ' + length + ' bytes]', length);
  }
}

function componentName(type: any): string {
  if (!type) return '';
  if (typeof type === 'function') return type.displayName || type.name || '';
  if (typeof type === 'object') {
    if (type.displayName) return type.displayName;
    if (type.render) return type.render.displayName || type.render.name || '';
    if (type.type) return componentName(type.type);
  }
  return '';
}

function headerValue(xhr: any, name: string): string {
  try {
    return xhr.getResponseHeader(name) || '';
  } catch (e) {
    return '';
  }
}

function parseHeaders(xhr: any): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    const raw: string = xhr.getAllResponseHeaders() || '';
    for (const line of raw.split(/\r?\n/)) {
      const index = line.indexOf(':');
      if (index > 0) out[line.slice(0, index).trim()] = line.slice(index + 1).trim();
    }
  } catch (e) {
  }
  return out;
}

export const rentgen = new RentgenClient();
export default rentgen;
