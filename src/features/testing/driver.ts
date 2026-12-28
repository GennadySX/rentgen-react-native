import type { Connection } from '../../core/connection';
import { g } from '../../utils/global';
import { onCommit } from '../../utils/react';
import { formatArg } from '../../utils/serialize';
import { findByTestID, findHandler } from './fibers';

declare const require: (name: string) => any;

const HANDLER_WAIT_MS = 1000;
const COMMIT_WAIT_MS = 300;

const RECORDED: Record<string, 'tap' | 'type'> = { onPress: 'tap', onChangeText: 'type' };

function fakeEvent(testID: string, extra: Record<string, unknown> = {}): any {
  return {
    nativeEvent: { testID, timestamp: Date.now(), ...extra },
    target: null,
    currentTarget: null,
    persist() {},
    preventDefault() {},
    stopPropagation() {},
    isDefaultPrevented: () => false,
    isPropagationStopped: () => false,
  };
}

function modules(): any[] {
  const out: any[] = [];
  try {
    out.push(['createElement', require('react')]);
  } catch (e) {
  }
  try {
    out.push(['jsx', require('react/jsx-runtime')]);
  } catch (e) {
  }
  try {
    out.push(['jsxDEV', require('react/jsx-dev-runtime')]);
  } catch (e) {
  }
  return out;
}

export class TestDriver {
  private readonly connection: Connection;
  private readonly roots = new Set<any>();
  private readonly wrapped = new WeakMap<Function, Map<string, Function>>();
  private recording = false;
  private driving = false;
  private commits = 0;
  private instrumented = false;

  constructor(connection: Connection) {
    this.connection = connection;
  }

  attach(): void {
    onCommit((root) => {
      this.roots.add(root);
      this.commits++;
    });
    this.instrument();
  }

  get isRecording(): boolean {
    return this.recording;
  }

  record(on: boolean): void {
    this.recording = !!on;
  }

  async tap(id: string, testID: string): Promise<void> {
    await this.drive(id, testID, (fibers) => {
      const hit = findHandler(fibers, 'onPress');
      if (!hit) throw new Error('No onPress for testID "' + testID + '"');
      return hit.handler(fakeEvent(testID));
    });
  }

  async type(id: string, testID: string, text: string, submit: boolean): Promise<void> {
    await this.drive(id, testID, async (fibers) => {
      const change = findHandler(fibers, 'onChangeText');
      if (!change) throw new Error('No onChangeText for testID "' + testID + '"');
      await change.handler(text);
      if (submit) {
        const done = findHandler(fibers, 'onSubmitEditing');
        if (done) await done.handler(fakeEvent(testID, { text }));
      }
    });
  }

  exists(id: string, testID: string): void {
    const ok = findByTestID(this.roots, testID).length > 0;
    this.connection.emit({ t: 'test.result', id, ok, error: ok ? '' : 'testID "' + testID + '" not found' });
  }

  private async drive(id: string, testID: string, run: (fibers: any[]) => unknown): Promise<void> {
    const fibers = findByTestID(this.roots, testID);
    if (!fibers.length) {
      this.connection.emit({ t: 'test.result', id, ok: false, error: 'testID "' + testID + '" not found' });
      return;
    }
    this.driving = true;
    const before = this.commits;
    try {
      await this.settle(run(fibers));
      await this.rendered(before);
      this.connection.emit({ t: 'test.result', id, ok: true, error: '' });
    } catch (e) {
      this.connection.emit({ t: 'test.result', id, ok: false, error: formatArg(e) });
    } finally {
      this.driving = false;
    }
  }

  private async rendered(before: number): Promise<void> {
    const deadline = Date.now() + COMMIT_WAIT_MS;
    while (this.commits === before && Date.now() < deadline) await this.pause(10);
    await this.pause(0);
  }

  private pause(ms: number): Promise<void> {
    return new Promise((resolve) => {
      g.setTimeout(resolve, ms);
    });
  }

  private settle(work: unknown): Promise<void> {
    return new Promise((resolve, reject) => {
      let answered = false;
      const timer = g.setTimeout(() => {
        answered = true;
        resolve();
      }, HANDLER_WAIT_MS);
      Promise.resolve(work).then(
        () => {
          g.clearTimeout(timer);
          resolve();
        },
        (e) => {
          g.clearTimeout(timer);
          if (answered) throw e;
          reject(e);
        },
      );
    });
  }

  wrapProps(props: any): any {
    if (!props || typeof props !== 'object' || typeof props.testID !== 'string') return props;
    let out = props;
    for (const name of Object.keys(RECORDED)) {
      const fn = props[name];
      if (typeof fn !== 'function' || (fn as any).__rentgenTest) continue;
      if (out === props) out = { ...props };
      out[name] = this.wrap(fn, name, props.testID);
    }
    return out;
  }

  private wrap(fn: Function, name: string, testID: string): Function {
    let byKey = this.wrapped.get(fn);
    if (!byKey) {
      byKey = new Map();
      this.wrapped.set(fn, byKey);
    }
    const key = name + '\u0000' + testID;
    const known = byKey.get(key);
    if (known) return known;
    const driver = this;
    const wrapper = function (this: unknown, ...args: any[]) {
      if (driver.recording && !driver.driving) {
        const event: Record<string, unknown> = { t: 'test.event', kind: RECORDED[name], testID, ts: Date.now() };
        if (name === 'onChangeText') event.text = typeof args[0] === 'string' ? args[0] : String(args[0]);
        driver.connection.emit(event);
      }
      return fn.apply(this, args);
    };
    (wrapper as any).__rentgenTest = true;
    byKey.set(key, wrapper);
    return wrapper;
  }

  private instrument(): void {
    if (this.instrumented) return;
    this.instrumented = true;
    const patch = (target: any, name: string) => {
      if (!target || typeof target[name] !== 'function' || target[name].__rentgenTest) return;
      const original = target[name];
      const driver = this;
      const patched = function (this: unknown, type: unknown, config: unknown, ...rest: unknown[]) {
        return original.call(this, type, driver.wrapProps(config), ...rest);
      };
      (patched as any).__rentgenTest = true;
      try {
        target[name] = patched;
      } catch (e) {
      }
    };
    for (const [kind, mod] of modules()) {
      if (kind === 'createElement') {
        patch(mod, 'createElement');
        if (mod && mod.default && mod.default !== mod) patch(mod.default, 'createElement');
      } else if (kind === 'jsx') {
        patch(mod, 'jsx');
        patch(mod, 'jsxs');
      } else {
        patch(mod, 'jsxDEV');
      }
    }
  }
}
