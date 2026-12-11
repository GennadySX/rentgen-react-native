import type { Connection } from '../../core/connection';
import { toJSON } from '../../utils/serialize';

export const DEFAULT_METHODS: Record<string, string> = {
  logEvent: 'event',
  logScreenView: 'screen',
  track: 'event',
  screen: 'screen',
  page: 'screen',
  identify: 'identify',
  setUserId: 'identify',
  setUserProperties: 'user',
  setUserProperty: 'user',
  logPurchase: 'event',
  logRevenue: 'event',
  revenue: 'event',
  alias: 'identify',
  group: 'user',
};

export class AnalyticsTracker {
  private readonly connection: Connection;

  constructor(connection: Connection) {
    this.connection = connection;
  }

  event(provider: string, name: string, params?: unknown, kind = 'event'): void {
    this.connection.emit({
      t: 'analytics',
      provider: String(provider),
      kind,
      name: String(name),
      params: toJSON(params === undefined ? null : params, 6),
      ts: Date.now(),
    });
  }

  wrap<T extends object>(provider: string, target: T, methods: Record<string, string> = DEFAULT_METHODS): T {
    if (!target || (target as any).__rentgenWrapped) return target;
    for (const method of Object.keys(methods)) {
      const original = (target as any)[method];
      if (typeof original !== 'function') continue;
      const kind = methods[method];
      const self = this;
      (target as any)[method] = function (this: unknown, ...args: unknown[]) {
        try {
          const [first, second] = args;
          if (typeof first === 'string') self.event(provider, first, second, kind);
          else self.event(provider, method, first, kind);
        } catch (e) {
        }
        return original.apply(this, args);
      };
    }
    try {
      Object.defineProperty(target, '__rentgenWrapped', { value: true });
    } catch (e) {
    }
    return target;
  }
}
