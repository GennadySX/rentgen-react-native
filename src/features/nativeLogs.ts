import type { Connection } from '../core/connection';
import { nativeModule } from '../core/device';
import { g } from '../utils/global';
import { formatArg } from '../utils/serialize';

const POLL_MS = 1000;
const MAX_BATCH = 500;

export type NativeLogEntry = { ts: number; level: string; tag: string; msg: string };

export class NativeLogs {
  private readonly connection: Connection;
  private timer: any = null;
  private since = 0;
  private busy = false;

  constructor(connection: Connection) {
    this.connection = connection;
  }

  get running(): boolean {
    return this.timer !== null;
  }

  start(): void {
    if (this.timer) return;
    const native = nativeModule();
    if (!native || typeof native.nativeLogs !== 'function') {
      this.connection.emit({ t: 'nlog.status', running: false, error: 'Native module RentgenNative is not linked: rebuild the app after installing rentgen-react-native' });
      return;
    }
    this.since = Date.now() - 5000;
    this.connection.emit({ t: 'nlog.status', running: true, error: '' });
    this.timer = g.setInterval(() => this.poll(), POLL_MS);
    this.poll();
  }

  stop(): void {
    if (!this.timer) return;
    g.clearInterval(this.timer);
    this.timer = null;
    this.connection.emit({ t: 'nlog.status', running: false, error: '' });
  }

  private async poll(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const entries: NativeLogEntry[] = await nativeModule().nativeLogs(this.since, MAX_BATCH);
      if (Array.isArray(entries) && entries.length) {
        this.since = Math.max(this.since, ...entries.map((e) => e.ts)) + 1;
        this.connection.emit({ t: 'nlog', entries });
      }
    } catch (e) {
      this.connection.emit({ t: 'nlog.status', running: this.running, error: formatArg(e) });
      this.stop();
    } finally {
      this.busy = false;
    }
  }
}
