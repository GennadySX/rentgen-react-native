import { toBase64 } from '../../core/secure';
import { BINARY_LIMIT, bytesOf } from '../network/body';
import type { Connection } from '../../core/connection';
import { g } from '../../utils/global';

const MAX_FRAME = 100000;
let nextId = 0;

function frameData(data: unknown): { data: string; binary: boolean; size: number; dataB64?: string } {
  if (typeof data === 'string') {
    return { data: data.length > MAX_FRAME ? data.slice(0, MAX_FRAME) : data, binary: false, size: data.length };
  }
  const size = data && typeof (data as any).byteLength === 'number' ? (data as any).byteLength : data && typeof (data as any).size === 'number' ? (data as any).size : 0;
  const bytes = size <= BINARY_LIMIT ? bytesOf(data) : undefined;
  return { data: '[binary ' + size + ' bytes]', binary: true, size, ...(bytes ? { dataB64: toBase64(bytes) } : {}) };
}

export function originalWebSocket(): any {
  return g.__RENTGEN_ORIGINAL_WS__ || g.WebSocket;
}

export class WebSocketInspector {
  private readonly connection: Connection;
  private hooked = false;

  constructor(connection: Connection) {
    this.connection = connection;
  }

  hook(): void {
    if (this.hooked || !g.WebSocket || g.__RENTGEN_ORIGINAL_WS__) return;
    this.hooked = true;
    const Original = g.WebSocket;
    g.__RENTGEN_ORIGINAL_WS__ = Original;
    const connection = this.connection;
    const Patched = function (this: any, url: string, protocols?: unknown, options?: unknown) {
      const socket = options !== undefined ? new Original(url, protocols, options) : protocols !== undefined ? new Original(url, protocols) : new Original(url);
      const id = 'ws' + ++nextId;
      connection.emit({ t: 'ws.open', id, url: String(url), protocols: protocols === undefined ? null : protocols, ts: Date.now() });
      const send = socket.send;
      socket.send = function (data: unknown) {
        connection.emit({ t: 'ws.frame', id, dir: 'out', ...frameData(data), ts: Date.now() });
        return send.apply(socket, arguments as any);
      };
      if (typeof socket.addEventListener === 'function') {
        socket.addEventListener('open', () => connection.emit({ t: 'ws.state', id, state: 'open', ts: Date.now() }));
        socket.addEventListener('message', (event: any) => connection.emit({ t: 'ws.frame', id, dir: 'in', ...frameData(event && event.data), ts: Date.now() }));
        socket.addEventListener('error', (event: any) => connection.emit({ t: 'ws.state', id, state: 'error', reason: String((event && event.message) || ''), ts: Date.now() }));
        socket.addEventListener('close', (event: any) => connection.emit({ t: 'ws.state', id, state: 'closed', code: event ? event.code : 0, reason: String((event && event.reason) || ''), ts: Date.now() }));
      }
      return socket;
    } as any;
    Patched.prototype = Original.prototype;
    for (const key of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) Patched[key] = Original[key];
    g.WebSocket = Patched;
  }
}
