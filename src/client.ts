import { Connection } from './core/connection';
import { hello } from './core/device';
import { CacheInspector } from './features/cache';
import { AnalyticsTracker } from './features/analytics/tracker';
import { CrashReports } from './features/crashes';
import { LocationSimulator } from './features/location';
import { Commands } from './features/commands';
import { expoSQLiteAdapter, opSQLiteAdapter, realmAdapter, watermelonAdapter } from './features/database/adapters';
import type { DatabaseAdapter } from './features/database/adapters';
import { DatabaseInspector } from './features/database/inspector';
import { DeviceMonitor } from './features/device';
import { hookConsole, logMessage } from './features/console';
import { hookErrors } from './features/errors';
import { LayoutInspector } from './features/layout/inspector';
import { NativeLogs } from './features/nativeLogs';
import { NativeStores } from './features/nativeStores';
import { NavigationTracker } from './features/navigation/tracker';
import { NetworkInspector } from './features/network/inspector';
import { PerformanceMonitor } from './features/performance/monitor';
import { Plugins } from './features/plugins';
import { PushSimulator } from './features/push';
import { apolloAdapter } from './features/query/adapters/apollo';
import { relayAdapter } from './features/query/adapters/relay';
import { rtkQueryAdapter } from './features/query/adapters/rtk';
import { swrAdapter } from './features/query/adapters/swr';
import { tanstackAdapter } from './features/query/adapters/tanstack';
import { urqlAdapter } from './features/query/adapters/urql';
import type { PushHandler, PushSample, PushTokenOptions } from './features/push';
import { QueryTracker } from './features/query/tracker';
import type { QueryAdapter } from './features/query/types';
import { StateTracker } from './features/state';
import { StorageTracker, asyncStorageAdapter, mmkvAdapter } from './features/storage';
import { TopicTracker } from './features/topics';
import { TestDriver } from './features/testing/driver';
import { WebSocketInspector } from './features/websocket/inspector';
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
  private readonly device = new DeviceMonitor(this.connection);
  private readonly cache = new CacheInspector(this.connection);
  private readonly layout = new LayoutInspector(this.connection);
  private readonly databases = new DatabaseInspector(this.connection);
  private readonly websockets = new WebSocketInspector(this.connection);
  private readonly navigation = new NavigationTracker(this.connection);
  private readonly queries = new QueryTracker(this.connection);
  private readonly analyticsTracker = new AnalyticsTracker(this.connection);
  private readonly nativeLogs = new NativeLogs(this.connection);
  private readonly crashes = new CrashReports(this.connection);
  private readonly pushes = new PushSimulator(this.connection);
  private readonly topics = new TopicTracker(this.connection);
  private readonly location = new LocationSimulator(this.connection);
  private readonly testing = new TestDriver(this.connection);
  private readonly natives = new NativeStores();

  connect(options: RentgenOptions = {}): this {
    const dev = typeof __DEV__ !== 'undefined' && !!__DEV__;
    if (!dev && !options.force) return this;
    if (this.connection.started) return this;
    this.connection.configure(options);
    const resolved = this.connection.options;
    if (resolved.console !== false) hookConsole(this.connection);
    if (resolved.network !== false) this.network.hook();
    if (resolved.errors !== false) {
      hookErrors(this.connection);
      this.crashes.install();
    }
    if (resolved.websocket !== false) this.websockets.hook();
    if (resolved.layout !== false) this.layout.attach();
    if (resolved.testing !== false) this.testing.attach();
    if (resolved.nativeDatabases !== false) this.databases.setDiscovery(() => this.natives.databases());
    this.location.install();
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

  trackUserDefaults(suite: string, name?: string): void {
    this.natives.addSuite(suite, name);
    this.syncNativeStorage();
  }

  private syncNativeStorage(): Promise<void> {
    if (this.connection.options.nativeStorage === false || !this.natives.available) return Promise.resolve();
    return this.natives
      .stores()
      .then((list) => {
        for (const [name, adapter] of list) {
          if (!this.storages.has(name)) this.storages.track(name, adapter);
        }
      })
      .catch(() => {});
  }

  trackStorage(name: string, adapter: StorageAdapter): void {
    this.storages.track(name, adapter);
  }

  trackDatabase(name: string, adapter: DatabaseAdapter): void {
    this.databases.track(name, adapter);
  }

  trackSQLite(name: string, db: any): void {
    const adapter = db && typeof db.getAllAsync === 'function' ? expoSQLiteAdapter(db) : opSQLiteAdapter(db);
    this.databases.track(name, adapter);
  }

  trackWatermelonDB(database: any, name = 'WatermelonDB'): void {
    this.databases.track(name, watermelonAdapter(database));
  }

  trackRealm(realm: any, name = 'Realm'): void {
    this.databases.track(name, realmAdapter(realm));
  }

  trackNavigation(navigationRef: any): () => void {
    return this.navigation.track(navigationRef);
  }

  trackQueryClient(queryClient: any, name = 'TanStack Query'): () => void {
    return this.queries.track(name, tanstackAdapter(queryClient));
  }

  trackRTKQuery(store: Store & { dispatch: (action: any) => any }, api: any, name?: string): () => void {
    const fallback = api.reducerPath === 'api' ? 'RTK Query' : 'RTK Query (' + api.reducerPath + ')';
    return this.queries.track(name || fallback, rtkQueryAdapter(store, api));
  }

  trackApolloClient(client: any, name = 'Apollo Client'): () => void {
    return this.queries.track(name, apolloAdapter(client));
  }

  trackSWR(config: { cache: any; mutate: any }, name = 'SWR'): () => void {
    return this.queries.track(name, swrAdapter(config));
  }

  trackUrql(client: any, name = 'urql'): () => void {
    return this.queries.track(name, urqlAdapter(client));
  }

  trackRelay(environment: any, name = 'Relay'): () => void {
    return this.queries.track(name, relayAdapter(environment));
  }

  trackQueries(name: string, adapter: QueryAdapter): () => void {
    return this.queries.track(name, adapter);
  }

  analytics(provider: string, name: string, params?: unknown, kind?: string): void {
    this.analyticsTracker.event(provider, name, params, kind);
  }

  wrapAnalytics<T extends object>(provider: string, instance: T, methods?: Record<string, string>): T {
    return this.analyticsTracker.wrap(provider, instance, methods);
  }

  onPush(handler: PushHandler): () => void {
    return this.pushes.onPush(handler);
  }

  pushSamples(list: PushSample[]): void {
    this.pushes.setSamples(list);
  }

  setPushToken(token: string, options?: PushTokenOptions): void {
    this.pushes.setPushToken(token, options);
  }

  subscribeToTopic(topic: string): Promise<void> {
    return this.topics.change(true, topic);
  }

  unsubscribeFromTopic(topic: string): Promise<void> {
    return this.topics.change(false, topic);
  }

  trackTopicSubscribe(topic: string, error?: unknown): void {
    this.topics.record(true, topic, error);
  }

  trackTopicUnsubscribe(topic: string, error?: unknown): void {
    this.topics.record(false, topic, error);
  }

  trackFirebaseMessaging(messaging: any): () => void {
    return this.topics.trackFirebase(messaging);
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
    this.pushes.sendSamples();
    this.pushes.sendToken();
    this.topics.send();
    this.location.send();
    this.plugins.sendAll();
    this.connection.flush();
    if (this.connection.options.errors !== false) this.crashes.send();
    this.states.pushAll();
    this.storages.pushAll();
    this.syncNativeStorage();
    this.databases.list();
    this.navigation.push();
    this.queries.push();
  }

  private onClose(): void {
    this.network.breakpoints.releaseAll();
    this.performance.stop();
    this.device.stop();
    this.nativeLogs.stop();
    this.layout.reset();
    this.testing.record(false);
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
      case 'device.start':
        this.device.start();
        break;
      case 'device.stop':
        this.device.stop();
        break;
      case 'device.speed':
        this.device.speed();
        break;
      case 'storage.refresh':
        this.syncNativeStorage().then(() => this.storages.pushAll());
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
      case 'layout.refresh':
        this.layout.refresh(message);
        break;
      case 'layout.capture':
        this.layout.capture(message);
        break;
      case 'layout.props':
        this.layout.details(String(message.id));
        break;
      case 'layout.highlight':
        this.layout.highlight(message.id ? String(message.id) : null);
        break;
      case 'db.refresh':
        this.databases.list();
        break;
      case 'db.query':
        this.databases.query(String(message.name), String(message.sql), text(message.id));
        break;
      case 'nav.refresh':
        this.navigation.push();
        break;
      case 'nav.navigate':
        this.navigation.navigate(String(message.name), message.params);
        break;
      case 'nav.back':
        this.navigation.back();
        break;
      case 'query.refresh':
        this.queries.push();
        break;
      case 'query.action':
        this.queries.act(String(message.action), text(message.hash), text(message.source));
        break;
      case 'nlog.start':
        this.nativeLogs.start();
        break;
      case 'nlog.stop':
        this.nativeLogs.stop();
        break;
      case 'push':
        this.pushes.push(message.payload);
        break;
      case 'push.deliver':
        this.pushes.deliver(message.payload);
        break;
      case 'location.set':
        this.location.set(message);
        break;
      case 'location.clear':
        this.location.clear();
        break;
      case 'deeplink':
        this.pushes.deeplink(String(message.url));
        break;
      case 'test.tap':
        this.testing.tap(text(message.id), String(message.testID));
        break;
      case 'test.type':
        this.testing.type(text(message.id), String(message.testID), text(message.text), !!message.submit);
        break;
      case 'test.exists':
        this.testing.exists(text(message.id), String(message.testID));
        break;
      case 'test.record':
        this.testing.record(!!message.on);
        break;
      default:
        break;
    }
  }
}
