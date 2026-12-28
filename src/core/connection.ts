import { DEFAULT_MAX_BODY, DEFAULT_PORT, HANDSHAKE_MS, MAX_QUEUE, RETRY_MS } from '../constants';
import type { Message, RentgenOptions, ResolvedOptions } from '../types';
import { g } from '../utils/global';
import { detectHost, launchPort } from './device';
import { SecureSession } from './secure';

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
  private secure: SecureSession | null = null;
  private handshakeTimer: any = null;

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
    if (!this.secure || !this.secure.ready) return;
    try {
      this.socket.send(this.secure.seal(text));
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
    const port = launchPort();
    const host = port ? 'localhost' : this.options.host || detectHost();
    let socket: any;
    try {
      socket = new WS('ws://' + host + ':' + (port || this.options.port));
    } catch (e) {
      this.scheduleRetry();
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      if (this.socket !== socket) return;
      let session: SecureSession;
      try {
        session = new SecureSession();
        socket.send(session.init());
      } catch (e) {
        this.drop(socket);
        return;
      }
      this.secure = session;
      this.handshakeTimer = g.setTimeout(() => this.drop(socket), HANDSHAKE_MS);
    };
    socket.onmessage = (event: any) => {
      if (this.socket !== socket || !this.secure) return;
      let message: any;
      try {
        message = JSON.parse(String(event.data));
      } catch (e) {
        return;
      }
      if (!this.secure.ready) {
        if (!this.secure.accept(message)) {
          this.drop(socket);
          return;
        }
        this.clearHandshake();
        this.open = true;
        if (this.handlers) this.handlers.onOpen();
        return;
      }
      const text = this.secure.open(message);
      if (text === null) {
        this.drop(socket);
        return;
      }
      try {
        if (this.handlers) this.handlers.onMessage(JSON.parse(text));
      } catch (e) {
      }
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.clearHandshake();
      this.secure = null;
      this.open = false;
      this.socket = null;
      if (this.handlers) this.handlers.onClose();
      this.scheduleRetry();
    };
    socket.onerror = () => {
    };
  }

  get secured(): boolean {
    return !!this.secure && this.secure.ready;
  }

  private clearHandshake(): void {
    if (this.handshakeTimer) g.clearTimeout(this.handshakeTimer);
    this.handshakeTimer = null;
  }

  private drop(socket: any): void {
    this.clearHandshake();
    try {
      socket.close();
    } catch (e) {
    }
    if (this.socket === socket) {
      this.socket = null;
      this.secure = null;
      if (this.open) {
        this.open = false;
        if (this.handlers) this.handlers.onClose();
      }
      this.scheduleRetry();
    }
  }

  private scheduleRetry(): void {
    if (this.retryTimer) return;
    this.retryTimer = g.setTimeout(() => {
      this.retryTimer = null;
      this.connect();
    }, RETRY_MS);
  }
}
