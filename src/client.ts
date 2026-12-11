import { Connection } from './core/connection';
import { hello } from './core/device';
import { CacheInspector } from './features/cache';
import { Commands } from './features/commands';
import { hookConsole, logMessage } from './features/console';
import { hookErrors } from './features/errors';
import { NetworkInspector } from './features/network/inspector';
import { PerformanceMonitor } from './features/performance/monitor';
import { Plugins } from './features/plugins';
import { StateTracker } from './features/state';
import { StorageTracker, asyncStorageAdapter, mmkvAdapter } from './features/storage';
import type { Plugin, PluginOptions, RentgenOptions, StorageAdapter, Store } from './types';

declare const __DEV__: boolean | undefined;

const text = (value: unknown) => (value === undefined ? '' : String(value));

export class RentgenClient {
  private readonly connection = new Connection();
  private readonly commands = new Commands(this.connection);
  private readonly states = new StateTracker(this.connection);
  private readonly storages = new StorageTracker(this.connection);
  private readonly plugins = new Plugins(this.connection);
  private readonly performance = new PerformanceMonitor(this.connection);
  private readonly network = new NetworkInspector(this.connection);
  private readonly cache = new CacheInspector(this.connection);

  connect(options: RentgenOptions = {}): this {
    const dev = typeof __DEV__ !== 'undefined' && !!__DEV__;
    if (!dev && !options.force) return this;
    if (this.connection.started) return this;
    this.connection.configure(options);
    const resolved = this.connection.options;
    if (resolved.console !== false) hookConsole(this.connection);
    if (resolved.network !== false) this.network.hook();
    if (resolved.errors !== false) hookErrors(this.connection);
    this.commands.registerBuiltins();
    this.connection.start({
      onOpen: () => this.onOpen(),
      onMessage: (message) => this.handle(message),
      onClose: () => this.onClose(),
    });
    return this;
  }

  log(...args: unknown[]): void {
    this.connection.emit(logMessage('log', args));
  }

  state(name: string, value: unknown): void {
    this.states.set(name, value);
  }

  trackRedux(store: Store & { dispatch?: (action: any) => any }, name = 'redux'): void {
    this.states.trackRedux(store, name);
  }

  reduxMiddleware(name = 'redux'): (api: { getState: () => unknown }) => (next: (a: any) => any) => (action: any) => any {
    return this.states.reduxMiddleware(name);
  }

  trackZustand(name: string, store: Store & { setState?: (partial: any) => void }): void {
    this.states.trackZustand(name, store);
  }

  trackAsyncStorage(asyncStorage: any, name = 'AsyncStorage'): void {
    this.storages.track(name, asyncStorageAdapter(asyncStorage));
  }

  trackMMKV(mmkv: any, name = 'MMKV'): void {
    this.storages.track(name, mmkvAdapter(mmkv));
    if (typeof mmkv.addOnValueChangedListener === 'function') {
      mmkv.addOnValueChangedListener(() => this.storages.schedule(name));
    }
  }

  trackStorage(name: string, adapter: StorageAdapter): void {
    this.storages.track(name, adapter);
  }

  plugin(options: PluginOptions): Plugin {
    return this.plugins.create(options);
  }

  command(name: string, title: string, run: (arg: string) => unknown, options: { arg?: boolean } = {}): void {
    this.commands.add(name, title, run, options);
  }

  private onOpen(): void {
    this.states.resetSent();
    this.connection.sendRaw(JSON.stringify(hello(this.connection.options.name)));
    this.commands.send();
    this.plugins.sendAll();
    this.connection.flush();
    this.states.pushAll();
    this.storages.pushAll();
  }

  private onClose(): void {
    this.network.breakpoints.releaseAll();
    this.performance.stop();
  }

  private handle(message: any): void {
    switch (message && message.t) {
      case 'run':
        this.commands.run(String(message.name), text(message.arg));
        break;
      case 'state.refresh':
        this.states.pushAll();
        break;
      case 'dispatch':
        this.states.dispatch(String(message.name), message.action);
        break;
      case 'rules':
        this.network.rules.update(message.list);
        break;
      case 'bp.resume':
        this.network.breakpoints.resume(message);
        break;
      case 'net.repeat':
        this.network.repeat(message);
        break;
      case 'plugin.run':
        this.plugins.run(String(message.id), String(message.name), text(message.arg));
        break;
      case 'perf.start':
        this.performance.start();
        break;
      case 'perf.stop':
        this.performance.stop();
        break;
      case 'storage.refresh':
        this.storages.pushAll();
        break;
      case 'storage.set':
        this.storages.set(String(message.name), String(message.key), String(message.value));
        break;
      case 'storage.remove':
        this.storages.remove(String(message.name), String(message.key));
        break;
      case 'cache.refresh':
        this.cache.refresh();
        break;
      case 'cache.read':
        this.cache.read(String(message.root), String(message.path));
        break;
      case 'cache.delete':
        this.cache.remove(String(message.root), text(message.path));
        break;
      default:
        break;
    }
  }
}
