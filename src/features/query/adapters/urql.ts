import { OperationLog } from '../log';
import type { QueryAdapter } from '../types';
import { MAX_OPERATIONS, documentName, operationTitle, patchMethod } from '../utils';

const START = 0;
const PULL = 0;
const CLOSE = 1;

type Source = (sink: (signal: any) => void) => void;

function tap(source: Source, hooks: { start: () => void; push: (value: any) => void; end: () => void }): Source {
  return (sink) => {
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      hooks.end();
    };
    source((signal) => {
      if (signal === 0) {
        end();
        sink(signal);
      } else if (signal.tag === START) {
        hooks.start();
        const talkback = signal[0];
        const start: any = [(kind: number) => {
          if (kind === CLOSE) end();
          talkback(kind);
        }];
        start.tag = START;
        sink(start);
      } else {
        hooks.push(signal[0]);
        sink(signal);
      }
    });
  };
}

function subscribe(source: Source, onValue: (value: any) => void): { unsubscribe: () => void } {
  let ended = false;
  let talkback: (kind: number) => void = () => {};
  source((signal) => {
    if (signal === 0) {
      ended = true;
    } else if (signal.tag === START) {
      talkback = signal[0];
      talkback(PULL);
    } else if (!ended) {
      onValue(signal[0]);
      if (!ended) talkback(PULL);
    }
  });
  return {
    unsubscribe: () => {
      if (ended) return;
      ended = true;
      talkback(CLOSE);
    },
  };
}

function withPromise(source: Source): any {
  const result: any = source;
  result.toPromise = () => new Promise((resolve) => {
    let settled = false;
    let subscription: { unsubscribe: () => void } | null = null;
    subscription = subscribe(source, (value) => {
      if (settled || value.stale || value.hasNext) return;
      settled = true;
      resolve(value);
      if (subscription) subscription.unsubscribe();
    });
    if (settled) subscription.unsubscribe();
  });
  result.then = (resolve: any, reject: any) => result.toPromise().then(resolve, reject);
  result.subscribe = (onValue: (value: any) => void) => subscribe(source, onValue);
  return result;
}

export function urqlAdapter(client: any): QueryAdapter {
  let notify: () => void = () => {};
  const log = new OperationLog(MAX_OPERATIONS, () => notify());
  const operations = new Map<string, any>();

  const observe = (source: Source, operation: any): any => {
    const name = documentName(operation.query);
    const id = operation.kind === 'mutation' ? log.nextId(name) : name + '#' + operation.key;
    const count = (delta: number) => {
      const entry = log.get(id);
      return Math.max(0, ((entry && entry.observers) || 0) + delta);
    };
    return withPromise(tap(source, {
      start: () => {
        if (operation.kind !== 'mutation') operations.set(id, operation);
        log.put(id, {
          type: operation.kind,
          key: { operation: name, variables: operation.variables, requestPolicy: operation.context && operation.context.requestPolicy },
          title: operationTitle(name, operation.variables),
          fetchStatus: 'fetching',
          observers: operation.kind === 'mutation' ? undefined : count(1),
          actions: operation.kind === 'query' ? ['refetch'] : [],
        });
      },
      push: (result) => {
        const failed = !!result.error;
        log.put(id, {
          status: failed ? 'error' : 'success',
          fetchStatus: result.stale || result.hasNext ? 'fetching' : 'idle',
          stale: !!result.stale,
          error: result.error,
          data: result.data,
          updatedAt: Date.now(),
        });
      },
      end: () => {
        if (operation.kind === 'mutation') log.put(id, { fetchStatus: 'idle' });
        else {
          const observers = count(-1);
          log.put(id, observers ? { observers } : { observers, fetchStatus: 'idle' });
        }
      },
    }));
  };

  const refetch = (id: string) => {
    const operation = operations.get(id);
    if (!operation || !log.get(id)) throw new Error('Query not found: ' + id);
    return client.executeRequestOperation(client.createRequestOperation('query', operation, { ...operation.context, requestPolicy: 'network-only' })).toPromise();
  };

  return {
    kind: 'urql',
    list: () => {
      const entries = log.list();
      for (const id of Array.from(operations.keys())) if (!log.get(id)) operations.delete(id);
      return entries;
    },
    subscribe: (changed) => {
      notify = changed;
      const restore = patchMethod(client, 'executeRequestOperation', (original) => function (this: any, operation: any) {
        const source = original.call(this, operation);
        return operation.kind === 'teardown' ? source : observe(source, operation);
      });
      return () => {
        notify = () => {};
        restore();
      };
    },
    actions: { refetch },
    invalidateAll: () => Promise.all(
      log.list().filter((entry) => entry.type === 'query' && (entry.observers || 0) > 0).map((entry) => refetch(entry.id)),
    ),
  };
}
