import type { Connection } from '../core/connection';
import { g } from '../utils/global';
import { formatArg } from '../utils/serialize';

function reportError(connection: Connection, error: unknown, kind: string): void {
  const e: any = error;
  const isError = e && typeof e === 'object' && ('message' in e || 'stack' in e);
  connection.emit({
    t: 'error',
    kind,
    name: isError ? String(e.name || 'Error') : 'Error',
    msg: isError ? String(e.message || '') : formatArg(error),
    stack: isError ? String(e.stack || '') : '',
    ts: Date.now(),
  });
}

export function hookErrors(connection: Connection): void {
  const utils = g.ErrorUtils;
  if (utils && typeof utils.getGlobalHandler === 'function' && typeof utils.setGlobalHandler === 'function') {
    const previous = utils.getGlobalHandler();
    utils.setGlobalHandler((error: unknown, isFatal?: boolean) => {
      try {
        reportError(connection, error, isFatal ? 'fatal' : 'error');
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
        reportError(connection, rejection, 'promise');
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
