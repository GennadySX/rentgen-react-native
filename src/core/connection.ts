import { DEFAULT_MAX_BODY, DEFAULT_PORT, MAX_QUEUE, RETRY_MS } from '../constants';
import type { Message, RentgenOptions, ResolvedOptions } from '../types';
import { g } from '../utils/global';
import { detectHost } from './device';

export type ConnectionHandlers = {
  onOpen: () => void;
  onMessage: (message: any) => void;
  onClose: () => void;
};

export class Connection {
  options: ResolvedOptions = { port: DEFAULT_PORT, maxBodySize: DEFAULT_MAX_BODY };
  started = false;
  open = false;
  private socket: any = null;
  private queue: string[] = [];
  private retryTimer: any = null;
  private handlers: ConnectionHandlers | null = null;

  configure(options: RentgenOptions): void {
    this.options = { ...this.options, ...options };
  }

  start(handlers: ConnectionHandlers): void {
    this.started = true;
    this.handlers = handlers;
    this.connect();
  }

  emit(message: Message): void {
    if (!this.started) return;
    let text: string;
    try {
      text = JSON.stringify(message);
    } catch (e) {
      return;
    }
    if (this.open && this.socket) {
      this.sendRaw(text);
    } else {
      this.queue.push(text);
      if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE);
    }
  }

  result(name: string, ok: boolean, msg: string): void {
    this.emit({ t: 'result', name, ok, msg });
  }

  sendRaw(text: string): void {
    try {
      this.socket.send(text);
    } catch (e) {
    }
  }

  flush(): void {
    const pending = this.queue;
    this.queue = [];
    for (const item of pending) this.sendRaw(item);
  }

  private connect(): void {
    const WS = g.__RENTGEN_ORIGINAL_WS__ || g.WebSocket;
    if (!WS) return;
    const host = this.options.host || detectHost();
    let socket: any;
    try {
      socket = new WS('ws://' + host + ':' + this.options.port);
    } catch (e) {
      this.scheduleRetry();
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      this.open = true;
      if (this.handlers) this.handlers.onOpen();
    };
    socket.onmessage = (event: any) => {
      try {
        if (this.handlers) this.handlers.onMessage(JSON.parse(String(event.data)));
      } catch (e) {
      }
    };
    socket.onclose = () => {
      this.open = false;
      this.socket = null;
      if (this.handlers) this.handlers.onClose();
      this.scheduleRetry();
    };
    socket.onerror = () => {
    };
  }

  private scheduleRetry(): void {
    if (this.retryTimer) return;
    this.retryTimer = g.setTimeout(() => {
      this.retryTimer = null;
      this.connect();
    }, RETRY_MS);
  }
}
