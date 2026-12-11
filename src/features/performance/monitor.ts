import type { Connection } from '../../core/connection';
import { nativeModule } from '../../core/device';
import type { Message } from '../../types';
import { g } from '../../utils/global';
import { RenderProfiler } from './renders';

const SAMPLE_MS = 1000;
const LAG_PROBE_MS = 50;
const NATIVE_TIMEOUT_MS = 500;

export class PerformanceMonitor {
  private readonly connection: Connection;
  private readonly profiler = new RenderProfiler();
  private stopper: (() => void) | null = null;
  private frames = 0;
  private lag = 0;

  constructor(connection: Connection) {
    this.connection = connection;
  }

  start(): void {
    if (this.stopper) return;
    let running = true;
    const raf = g.requestAnimationFrame;
    const frame = () => {
      if (!running) return;
      this.frames++;
      raf(frame);
    };
    if (typeof raf === 'function') raf(frame);
    let expected = Date.now() + LAG_PROBE_MS;
    const lagTimer = g.setInterval(() => {
      const now = Date.now();
      const lag = now - expected;
      if (lag > this.lag) this.lag = lag;
      expected = now + LAG_PROBE_MS;
    }, LAG_PROBE_MS);
    const detach = this.profiler.attach();
    const native = nativeModule();
    if (native && typeof native.start === 'function') native.start();
    this.reset();
    let last = Date.now();
    const timer = g.setInterval(() => {
      const now = Date.now();
      const seconds = Math.max((now - last) / 1000, 0.001);
      last = now;
      const message = this.sample(now, seconds);
      this.reset();
      this.send(message, native);
    }, SAMPLE_MS);
    this.stopper = () => {
      running = false;
      g.clearInterval(lagTimer);
      g.clearInterval(timer);
      detach();
      if (native && typeof native.stop === 'function') native.stop();
    };
  }

  stop(): void {
    if (!this.stopper) return;
    this.stopper();
    this.stopper = null;
  }

  private reset(): void {
    this.frames = 0;
    this.lag = 0;
    this.profiler.reset();
  }

  private sample(now: number, seconds: number): Message {
    const message: Message = {
      t: 'perf',
      ts: now,
      jsFps: Math.round(this.frames / seconds),
      jsLag: Math.max(0, Math.round(this.lag)),
      commits: this.profiler.commits,
      renderMs: Math.round(this.profiler.renderMs * 10) / 10,
    };
    try {
      const hermes = g.HermesInternal;
      const stats = hermes && typeof hermes.getInstrumentedStats === 'function' ? hermes.getInstrumentedStats() : null;
      if (stats) {
        message.heapUsed = stats.js_allocatedBytes;
        message.heapSize = stats.js_heapSize;
        message.gcs = stats.js_numGCs;
      }
    } catch (e) {
    }
    message.renders = this.profiler.top(30);
    return message;
  }

  private send(message: Message, native: any): void {
    if (!native || typeof native.sample !== 'function') {
      this.connection.emit(message);
      return;
    }
    let sent = false;
    const send = (data: unknown) => {
      if (sent) return;
      sent = true;
      if (data && typeof data === 'object') message.native = data;
      this.connection.emit(message);
    };
    g.setTimeout(() => send(null), NATIVE_TIMEOUT_MS);
    Promise.resolve()
      .then(() => native.sample())
      .then(send, () => send(null));
  }
}
