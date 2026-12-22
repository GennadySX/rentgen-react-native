import type { Connection } from '../core/connection';
import { nativeModule } from '../core/device';
import { formatArg } from '../utils/serialize';

type TopicEvent = { subscribe: boolean; topic: string; error?: string; ts: number };

type Method = 'subscribeToTopic' | 'unsubscribeFromTopic';

const MAX_EARLY = 100;

const errorText = (e: unknown) => (e && typeof (e as any).message === 'string' && (e as any).message ? (e as any).message : formatArg(e));

export function normalizeTopic(topic: unknown): string {
  const name = String(topic === undefined || topic === null ? '' : topic).trim();
  return name.startsWith('/topics/') ? name.slice(8) : name;
}

export class TopicTracker {
  private readonly connection: Connection;
  private readonly topics = new Set<string>();
  private early: TopicEvent[] = [];
  private chain: Promise<void> = Promise.resolve();
  private loaded = false;
  private firebase: Record<Method, (topic: string, ...rest: unknown[]) => Promise<unknown>> | null = null;

  constructor(connection: Connection) {
    this.connection = connection;
  }

  trackFirebase(messaging: any): () => void {
    const instance = typeof messaging === 'function' ? messaging() : messaging;
    const original = {} as Record<Method, any>;
    const calls = {} as Record<Method, (topic: string, ...rest: unknown[]) => Promise<unknown>>;
    for (const method of ['subscribeToTopic', 'unsubscribeFromTopic'] as Method[]) {
      original[method] = instance[method];
      if (typeof original[method] !== 'function') throw new Error('Firebase messaging has no ' + method);
      calls[method] = async (topic, ...rest) => {
        const name = normalizeTopic(topic);
        try {
          const out = await original[method].call(instance, topic, ...rest);
          this.record(method === 'subscribeToTopic', name);
          return out;
        } catch (e) {
          this.record(method === 'subscribeToTopic', name, e);
          throw e;
        }
      };
    }
    try {
      instance.subscribeToTopic = calls.subscribeToTopic;
      instance.unsubscribeFromTopic = calls.unsubscribeFromTopic;
    } catch (e) {
    }
    this.firebase = calls;
    return () => {
      if (this.firebase === calls) this.firebase = null;
      try {
        if (instance.subscribeToTopic === calls.subscribeToTopic) instance.subscribeToTopic = original.subscribeToTopic;
        if (instance.unsubscribeFromTopic === calls.unsubscribeFromTopic) instance.unsubscribeFromTopic = original.unsubscribeFromTopic;
      } catch (e) {
      }
    };
  }

  async change(subscribe: boolean, topic: string): Promise<void> {
    const name = normalizeTopic(topic);
    if (!name) return;
    if (this.firebase) {
      await this.firebase[subscribe ? 'subscribeToTopic' : 'unsubscribeFromTopic'](name);
      return;
    }
    const native = nativeModule();
    try {
      if (native && typeof native.firebaseTopic === 'function') await native.firebaseTopic(subscribe, name);
    } catch (e) {
      this.record(subscribe, name, e);
      throw e;
    }
    this.record(subscribe, name);
  }

  record(subscribe: boolean, topic: string, error?: unknown): void {
    const name = normalizeTopic(topic);
    if (!name) return;
    const event: TopicEvent = { subscribe, topic: name, ts: Date.now() };
    if (error !== undefined && error !== null) event.error = errorText(error);
    this.enqueue(() => this.apply(event));
  }

  send(): void {
    this.enqueue(() => {
      const waiting = this.early;
      this.early = [];
      for (const event of waiting) this.connection.emit(this.message(event));
      if (this.connection.open) this.connection.emit(this.message());
    });
  }

  private enqueue(step: () => void): void {
    this.chain = this.chain.then(() => this.load()).then(step).catch(() => {});
  }

  private async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    const native = nativeModule();
    if (!native || typeof native.loadTopics !== 'function') return;
    try {
      const saved = await native.loadTopics();
      if (Array.isArray(saved)) for (const topic of saved) this.topics.add(String(topic));
    } catch (e) {
    }
  }

  private apply(event: TopicEvent): void {
    if (event.error === undefined) {
      const changed = event.subscribe ? !this.topics.has(event.topic) : this.topics.has(event.topic);
      if (event.subscribe) this.topics.add(event.topic);
      else this.topics.delete(event.topic);
      const native = nativeModule();
      if (changed && native && typeof native.saveTopics === 'function') native.saveTopics(this.sorted());
    }
    if (this.connection.started) {
      this.connection.emit(this.message(event));
      return;
    }
    this.early.push(event);
    if (this.early.length > MAX_EARLY) this.early.shift();
  }

  private sorted(): string[] {
    return Array.from(this.topics).sort();
  }

  private message(event?: TopicEvent): { t: string; [key: string]: unknown } {
    const out: { t: string; [key: string]: unknown } = { t: 'push.topics', topics: this.sorted(), ts: event ? event.ts : Date.now() };
    if (event) {
      const details: Record<string, unknown> = { op: event.subscribe ? 'subscribe' : 'unsubscribe', topic: event.topic, ok: event.error === undefined };
      if (event.error !== undefined) details.error = event.error;
      out.event = details;
    }
    return out;
  }
}
