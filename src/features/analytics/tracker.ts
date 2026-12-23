import type { Connection } from '../../core/connection';
import { g } from '../../utils/global';
import { toJSON } from '../../utils/serialize';
import { GENERIC_METHODS, call, findPreset } from './providers';
import type { AnalyticsCall, CallReader } from './providers';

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

  wrap<T extends object>(provider: string, target: T, methods?: Record<string, string>): T {
    if (!target || (target as any).__rentgenWrapped) return target;
    const emit = (c: AnalyticsCall | null) => {
      if (!c) return;
      try {
        this.event(provider, c.name, c.params, c.kind);
      } catch (e) {
      }
    };
    let hooked = false;
    if (methods) {
      const readers: Record<string, CallReader> = {};
      for (const method of Object.keys(methods)) readers[method] = call(methods[method]);
      hooked = this.patch(target, readers, emit);
    } else {
      hooked = this.wrapKnown(provider, target, emit);
    }
    try {
      Object.defineProperty(target, '__rentgenWrapped', { value: true });
    } catch (e) {
    }
    if (!hooked && g.console) {
      g.console.warn(`[RentGen] wrapAnalytics('${provider}'): nothing to mirror on this object. Pass the SDK instance, or call rentgen.analytics(provider, name, params).`);
    }
    return target;
  }

  private wrapKnown(provider: string, target: any, emit: (c: AnalyticsCall | null) => void): boolean {
    const preset = findPreset(provider);
    const source = target.__esModule && target.default && typeof target.default !== 'string' ? target.default : target;
    let attached = false;
    if (preset && preset.attach) {
      try {
        attached = preset.attach(target, emit);
      } catch (e) {
      }
    }
    if (attached) {
      const { setUserId } = GENERIC_METHODS;
      this.patch(source, { setUserId }, emit);
      return true;
    }
    const readers: Record<string, CallReader | null> = { ...GENERIC_METHODS, ...(preset && preset.methods) };
    let hooked = this.patch(source, readers, emit);
    try {
      const nested = preset && preset.nested && preset.nested(source);
      if (nested) hooked = this.patch(nested.target, nested.methods, emit) || hooked;
    } catch (e) {
    }
    return hooked;
  }

  private patch(target: any, readers: Record<string, CallReader | null>, emit: (c: AnalyticsCall | null) => void): boolean {
    let depth = 0;
    let hooked = false;
    for (const method of Object.keys(readers)) {
      const read = readers[method];
      const original = target[method];
      if (!read || typeof original !== 'function') continue;
      const mirrored = function (this: unknown, ...args: unknown[]) {
        if (depth === 0) {
          try {
            emit(read(args, method));
          } catch (e) {
          }
        }
        depth++;
        try {
          return original.apply(this, args);
        } finally {
          depth--;
        }
      };
      try {
        target[method] = mirrored;
        hooked = hooked || target[method] === mirrored;
      } catch (e) {
      }
    }
    return hooked;
  }
}
