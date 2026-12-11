import type { Connection } from '../core/connection';
import { reactNative } from '../core/device';
import { formatArg } from '../utils/serialize';

export type PushHandler = (payload: any) => unknown;

export class PushSimulator {
  private readonly connection: Connection;
  private readonly handlers = new Set<PushHandler>();

  constructor(connection: Connection) {
    this.connection = connection;
  }

  onPush(handler: PushHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  async push(payload: unknown): Promise<void> {
    let data: unknown = payload;
    if (typeof payload === 'string') {
      try {
        data = JSON.parse(payload);
      } catch (e) {
        data = { body: payload };
      }
    }
    if (!this.handlers.size) {
      this.connection.result('push', false, 'No push handler: register one with rentgen.onPush(handler)');
      return;
    }
    try {
      for (const handler of Array.from(this.handlers)) await handler(data);
      this.connection.result('push', true, 'Delivered to ' + this.handlers.size + ' handler(s)');
    } catch (e) {
      this.connection.result('push', false, formatArg(e));
    }
  }

  async deeplink(url: string): Promise<void> {
    const RN = reactNative();
    try {
      if (!RN || !RN.Linking) throw new Error('Linking is not available');
      await RN.Linking.openURL(url);
      this.connection.result('deeplink', true, url);
    } catch (e) {
      this.connection.result('deeplink', false, formatArg(e));
    }
  }
}
