import type { Connection } from '../../core/connection';
import { g, sleep } from '../../utils/global';
import { toStrings } from '../../utils/serialize';
import { bodyToString, clipText, rawBody as encodeBody } from './body';
import type { Breakpoints } from './breakpoints';
import type { Rule } from './rules';
import { byteSize, isLost, transferMs } from './throttle';
import { failXHR, fulfilXHR, parseHeaders, readResponse } from './xhr';
import type { WireRequest, WireResponse } from './xhr';

export type ManagedState = { aborted: boolean; inner: any };

type Outcome = { response?: WireResponse; raw?: unknown; encoded?: string; error?: string; kind?: string };

export type RequestInfo = { id: string; method: string; url: string; headers: Record<string, string> };

function perform(app: any, request: WireRequest, body: unknown, state: ManagedState): Promise<Outcome> {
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
          readResponse(x, (text, _size, encoded) => resolve({ response: { status: x.status, headers, body: text }, raw: x.response, encoded }), (text) => text);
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

export async function runManaged(
  connection: Connection,
  breakpoints: Breakpoints,
  xhr: any,
  info: RequestInfo,
  rawBody: unknown,
  rule: Rule,
): Promise<void> {
  const max = connection.options.maxBodySize;
  const state: ManagedState = { aborted: false, inner: null };
  xhr.__rgManaged = state;
  const id = info.id;
  const started = Date.now();
  let request: WireRequest = { method: info.method, url: info.url, headers: { ...info.headers }, body: bodyToString(rawBody, max) };
  let sendBody: unknown = rawBody;
  let encoded: string | undefined;
  connection.emit({ t: 'net.start', id, method: request.method, url: request.url, headers: request.headers, body: request.body, bodyB64: encodeBody(rawBody, request.headers), ts: started, action: rule.action, rule: rule.id });
  const end = (response: WireResponse | null, error: string) => {
    connection.emit({
      t: 'net.end',
      id,
      status: response ? response.status : 0,
      headers: response ? response.headers : {},
      body: response ? clipText(response.body, max) : '',
      bodyB64: encoded,
      ms: Date.now() - started,
      size: response ? response.body.length : 0,
      error,
    });
  };
  const failWith = (message: string, kind: string) => {
    end(null, message);
    failXHR(xhr, kind);
  };
  try {
    if (rule.action === 'breakpoint' && rule.onRequest !== false) {
      const answer = await breakpoints.pause(id, 'request', { request });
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
        connection.emit({ t: 'net.update', id, method: request.method, url: request.url, headers: request.headers, body: request.body, bodyB64: encodeBody(sendBody, request.headers) });
      }
    }
    const wait = (rule.delayMs || 0) + transferMs(byteSize(sendBody, request.body), rule.upKbps);
    if (wait > 0) await sleep(wait);
    if (state.aborted) return;
    if (isLost(rule)) {
      failWith('Network request failed', 'error');
      return;
    }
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
      const result = await perform(xhr, request, sendBody, state);
      if (state.aborted) return;
      if (!result.response) {
        failWith(result.error || 'Network request failed', result.kind || 'error');
        return;
      }
      response = result.response;
      raw = result.raw;
      encoded = result.encoded;
    }
    const receive = transferMs(byteSize(raw, response.body), rule.downKbps);
    if (receive > 0) await sleep(receive);
    if (state.aborted) return;
    if (rule.action === 'breakpoint' && rule.onResponse) {
      const answer = await breakpoints.pause(id, 'response', { request, response });
      if (state.aborted) return;
      if (answer.abort) {
        failWith('Aborted in Rentgen', 'abort');
        return;
      }
      if (answer.response) {
        const r = answer.response;
        const body = typeof r.body === 'string' ? r.body : response.body;
        if (body !== response.body) {
          raw = undefined;
          encoded = undefined;
        }
        response = {
          status: Number(r.status) || response.status,
          headers: r.headers ? toStrings(r.headers) : response.headers,
          body,
        };
      }
    }
    end(response, '');
    fulfilXHR(xhr, request.url, response, raw);
  } catch (e) {
    failWith(String(e), 'error');
  }
}
