import { METRO_NOISE } from '../../constants';
import type { Connection } from '../../core/connection';
import { g } from '../../utils/global';
import { toStrings } from '../../utils/serialize';
import { bodyToString, clipText, rawBody } from './body';
import { fromBase64 } from '../../core/secure';
import { Breakpoints } from './breakpoints';
import { runManaged } from './managed';
import type { ManagedState, RequestInfo } from './managed';
import { Rules } from './rules';
import { fire, parseHeaders, readResponse, setOwn } from './xhr';

export class NetworkInspector {
  readonly rules = new Rules();
  readonly breakpoints: Breakpoints;
  private readonly connection: Connection;
  private counter = 0;

  constructor(connection: Connection) {
    this.connection = connection;
    this.breakpoints = new Breakpoints(connection);
  }

  hook(): void {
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
      const info: RequestInfo | undefined = this.__rg;
      if (!this.__rgSkip && info && !self.ignored(info.url)) {
        const rule = self.rules.match(info.method, info.url);
        if (rule) {
          runManaged(self.connection, self.breakpoints, this, info, body, rule);
          return undefined;
        }
        self.observe(this, info, body);
      }
      return originalSend.apply(this, arguments as any);
    };
  }

  repeat(message: any): void {
    const doFetch = g.fetch;
    if (typeof doFetch !== 'function') return;
    const method = String(message.method || 'GET').toUpperCase();
    const body = method === 'GET' || method === 'HEAD' || !message.body ? undefined : typeof message.bodyB64 === 'string' ? fromBase64(message.bodyB64) : String(message.body);
    Promise.resolve()
      .then(() => doFetch(String(message.url), { method, headers: toStrings(message.headers), body }))
      .catch(() => {
      });
  }

  private observe(xhr: any, info: RequestInfo, body: unknown): void {
    const max = this.connection.options.maxBodySize;
    const started = Date.now();
    let failure = '';
    this.connection.emit({
      t: 'net.start',
      id: info.id,
      method: info.method,
      url: info.url,
      headers: info.headers,
      body: bodyToString(body, max),
      bodyB64: rawBody(body, info.headers),
      ts: started,
    });
    const finish = (text: string, size: number, raw?: string) => {
      this.connection.emit({
        t: 'net.end',
        id: info.id,
        status: xhr.status || 0,
        headers: parseHeaders(xhr),
        body: text,
        bodyB64: raw,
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
          readResponse(xhr, finish, (text) => clipText(text, max));
        } catch (e) {
          finish('', 0);
        }
      });
    } catch (e) {
    }
  }

  private ignored(url: string): boolean {
    const port = ':' + this.connection.options.port;
    if (url.indexOf(port) !== -1 && url.indexOf('ws') === 0) return true;
    for (const noise of METRO_NOISE) {
      if (url.indexOf(noise) !== -1) return true;
    }
    for (const rule of this.connection.options.ignoreUrls || []) {
      if (typeof rule === 'string' ? url.indexOf(rule) !== -1 : rule.test(url)) return true;
    }
    return false;
  }
}
