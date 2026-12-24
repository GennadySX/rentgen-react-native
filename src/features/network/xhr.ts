import { rawBody, rawLimit } from './body';
import { g } from '../../utils/global';
import { safeStringify } from '../../utils/serialize';

export type WireRequest = { method: string; url: string; headers: Record<string, string>; body: string };
export type WireResponse = { status: number; headers: Record<string, string>; body: string };

export function lookup(headers: Record<string, string>, name: string): string {
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) return headers[key];
  }
  return '';
}

export function fire(xhr: any, type: string): void {
  let event: any;
  try {
    event = typeof g.Event === 'function' ? new g.Event(type) : { type };
  } catch (e) {
    event = { type };
  }
  if (typeof xhr.dispatchEvent === 'function') {
    try {
      xhr.dispatchEvent(event);
      return;
    } catch (e) {
    }
  }
  const handler = xhr['on' + type];
  if (typeof handler === 'function') {
    try {
      handler.call(xhr, event);
    } catch (e) {
    }
  }
}

export function setOwn(target: any, key: string, value: unknown): void {
  try {
    Object.defineProperty(target, key, { value, configurable: true, writable: true, enumerable: true });
  } catch (e) {
  }
}

export function headerValue(xhr: any, name: string): string {
  try {
    return xhr.getResponseHeader(name) || '';
  } catch (e) {
    return '';
  }
}

export function parseHeaders(xhr: any): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    const raw: string = xhr.getAllResponseHeaders() || '';
    for (const line of raw.split(/\r?\n/)) {
      const index = line.indexOf(':');
      if (index > 0) out[line.slice(0, index).trim()] = line.slice(index + 1).trim();
    }
  } catch (e) {
  }
  return out;
}

export function fulfilXHR(xhr: any, url: string, response: WireResponse, raw: unknown): void {
    const type: string = xhr.responseType || '';
    let value: unknown = response.body;
    if (raw !== undefined && raw !== null) {
      value = raw;
    } else if (type === 'json') {
      try {
        value = JSON.parse(response.body);
      } catch (e) {
        value = null;
      }
    } else if (type === 'blob') {
      try {
        value = new g.Blob([response.body], { type: lookup(response.headers, 'content-type'), lastModified: Date.now() });
      } catch (e) {
        value = response.body;
      }
    } else if (type === 'arraybuffer' && typeof g.TextEncoder === 'function') {
      value = new g.TextEncoder().encode(response.body).buffer;
    }
    const lines = Object.keys(response.headers).map((key) => key + ': ' + response.headers[key]).join('\r\n');
    setOwn(xhr, 'readyState', 4);
    setOwn(xhr, 'status', response.status);
    setOwn(xhr, 'statusText', '');
    setOwn(xhr, 'responseURL', url);
    setOwn(xhr, 'response', value);
    if (type === '' || type === 'text') setOwn(xhr, 'responseText', response.body);
    setOwn(xhr, 'getAllResponseHeaders', () => lines);
    setOwn(xhr, 'getResponseHeader', (name: string) => lookup(response.headers, name) || null);
    fire(xhr, 'readystatechange');
    fire(xhr, 'load');
    fire(xhr, 'loadend');
  }
export function failXHR(xhr: any, kind: string): void {
    setOwn(xhr, 'readyState', 4);
    setOwn(xhr, 'status', 0);
    fire(xhr, 'readystatechange');
    fire(xhr, kind);
    fire(xhr, 'loadend');
  }
export function readResponse(xhr: any, finish: (text: string, size: number, raw?: string) => void, clip: (text: string) => string): void {
    const type: string = xhr.responseType || '';
    if (type === '' || type === 'text') {
      const text: string = xhr.responseText || '';
      finish(clip(text), text.length);
      return;
    }
    if (type === 'json') {
      const text = xhr.response === null || xhr.response === undefined ? '' : safeStringify(xhr.response, 30, 5000000);
      finish(clip(text), text.length);
      return;
    }
    if (type === 'blob' && xhr.response && typeof g.FileReader !== 'undefined') {
      const blob = xhr.response;
      const size: number = blob.size || 0;
      const contentType = String(blob.type || headerValue(xhr, 'content-type') || '').toLowerCase();
      const textual = contentType === '' || /json|text|xml|javascript|html|urlencoded|graphql/.test(contentType);
      if (!textual || size > 5000000) {
        const label = '[' + (contentType || 'binary') + ', ' + size + ' bytes]';
        if (size === 0 || size > rawLimit(contentType)) {
          finish(label, size);
          return;
        }
        const loader = new g.FileReader();
        loader.onload = () => finish(label, size, String(loader.result || '').split(',')[1] || undefined);
        loader.onerror = () => finish(label, size);
        loader.readAsDataURL(blob);
        return;
      }
      const reader = new g.FileReader();
      reader.onload = () => finish(clip(String(reader.result || '')), size);
      reader.onerror = () => finish('[unreadable body]', size);
      reader.readAsText(blob);
      return;
    }
    const length = xhr.response && xhr.response.byteLength ? xhr.response.byteLength : 0;
    finish('[' + type + ', ' + length + ' bytes]', length, rawBody(xhr.response, { 'content-type': String(headerValue(xhr, 'content-type') || '') }));
  }
