import type { Connection } from '../core/connection';
import { g } from '../utils/global';
import { formatArg } from '../utils/serialize';

const LEVELS = ['log', 'info', 'warn', 'error', 'debug'] as const;

export function logMessage(level: string, args: unknown[]): Record<string, unknown> {
  return { t: 'log', level, msg: args.map(formatArg).join(' '), ts: Date.now() };
}

export function hookConsole(connection: Connection): void {
  const target: any = g.console;
  if (!target) return;
  for (const level of LEVELS) {
    const original = target[level];
    if (typeof original !== 'function') continue;
    target[level] = (...args: unknown[]) => {
      try {
        connection.emit(logMessage(level, args));
      } catch (e) {
      }
      return original.apply(target, args);
    };
  }
}
