import type { Connection } from '../core/connection';
import { nativeModule, reactNative } from '../core/device';
import { formatArg } from '../utils/serialize';

export type PushHandler = (payload: any) => unknown;

export type PushSample = { name: string; payload: unknown };
export type PushTokenOptions = { env?: 'sandbox' | 'production' };

type Payload = Record<string, unknown>;

const RESERVED = ['title', 'subtitle', 'body', 'badge', 'sound', 'data'];

const isObject = (value: unknown): value is Payload => typeof value === 'object' && value !== null && !Array.isArray(value);

const errorText = (e: unknown) => (e && typeof (e as any).message === 'string' && (e as any).message ? (e as any).message : formatArg(e));

export function parsePushPayload(payload: unknown): unknown {
  if (typeof payload !== 'string') return payload;
  try {
    return JSON.parse(payload);
  } catch (e) {
    return { body: payload };
  }
}

export function stringifyPushValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value);
  } catch (e) {
    return String(value);
  }
}

function customKeys(payload: Payload, skip: string[]): Payload {
  const out: Payload = {};
  for (const key of Object.keys(payload)) if (!skip.includes(key)) out[key] = payload[key];
  const data = payload.data;
  if (isObject(data)) Object.assign(out, data);
  else if (data !== undefined) out.data = data;
  return out;
}

export function fcmExtras(payload: Payload, now = Date.now()): Record<string, string> {
  const aps = payload.aps;
  let title: unknown = payload.title;
  let body: unknown = payload.body;
  let data: Payload;
  if (aps !== undefined) {
    const alert = isObject(aps) ? aps.alert : undefined;
    title = isObject(alert) ? alert.title : undefined;
    body = isObject(alert) ? alert.body : typeof alert === 'string' ? alert : undefined;
    data = customKeys(payload, ['aps', 'data']);
  } else {
    data = customKeys(payload, RESERVED);
  }
  const extras: Record<string, string> = { 'google.message_id': 'rentgen-' + now, from: 'rentgen' };
  const hasTitle = title !== undefined && title !== null;
  const hasBody = body !== undefined && body !== null;
  if (hasTitle || hasBody) {
    extras['gcm.n.e'] = '1';
    if (hasTitle) extras['gcm.notification.title'] = stringifyPushValue(title);
    if (hasBody) extras['gcm.notification.body'] = stringifyPushValue(body);
  }
  for (const key of Object.keys(data)) extras[key] = stringifyPushValue(data[key]);
  return extras;
}

export function apnsUserInfo(payload: Payload, now = Date.now()): Payload {
  let out: Payload;
  if (payload.aps !== undefined) {
    out = { ...payload };
  } else {
    out = customKeys(payload, RESERVED);
    const alert: Payload = {};
    for (const key of ['title', 'subtitle', 'body']) {
      if (payload[key] !== undefined && payload[key] !== null) alert[key] = payload[key];
    }
    const aps: Payload = {};
    if (Object.keys(alert).length) {
      aps.alert = alert;
      aps.sound = payload.sound !== undefined && payload.sound !== null ? payload.sound : 'default';
    } else {
      aps['content-available'] = 1;
    }
    if (payload.badge !== undefined && payload.badge !== null) aps.badge = payload.badge;
    out.aps = aps;
  }
  if (out['gcm.message_id'] === undefined) out['gcm.message_id'] = 'rentgen-' + now;
  return out;
}

export class PushSimulator {
  private readonly connection: Connection;
  private readonly handlers = new Set<PushHandler>();
  private samples: PushSample[] = [];
  private token: { token: string; env?: 'sandbox' | 'production' } | null = null;

  constructor(connection: Connection) {
    this.connection = connection;
  }

  onPush(handler: PushHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  setSamples(list: PushSample[]): void {
    this.samples = (Array.isArray(list) ? list : []).filter((item) => item && item.payload !== undefined);
    this.sendSamples();
  }

  sendSamples(): void {
    if (!this.samples.length) return;
    const list = this.samples.map((item) => ({
      name: String(item.name || ''),
      payload: typeof item.payload === 'string' ? item.payload : safeJSON(item.payload),
    }));
    this.connection.emit({ t: 'push.samples', list });
  }

  setPushToken(token: string, options: PushTokenOptions = {}): void {
    this.token = token ? { token: String(token), env: options.env } : null;
    if (this.connection.open) this.sendToken();
  }

  sendToken(): void {
    if (!this.token) return;
    const RN = reactNative();
    const message: Record<string, unknown> = {
      t: 'push.token',
      token: this.token.token,
      platform: RN && RN.Platform ? String(RN.Platform.OS) : '',
    };
    if (this.token.env) message.env = this.token.env;
    this.connection.emit(message);
  }

  async push(payload: unknown): Promise<void> {
    const data = parsePushPayload(payload);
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

  async deliver(payload: unknown): Promise<void> {
    const data = parsePushPayload(payload);
    const parts: string[] = [];
    const errors: string[] = [];
    if (this.handlers.size) {
      const count = this.handlers.size;
      try {
        for (const handler of Array.from(this.handlers)) await handler(data);
        parts.push('onPush handlers (' + count + ')');
      } catch (e) {
        errors.push('onPush handler failed: ' + errorText(e));
      }
    }
    const native = nativeModule();
    const RN = reactNative();
    const os = RN && RN.Platform ? RN.Platform.OS : '';
    if (native && typeof native.deliverPush === 'function' && (os === 'ios' || os === 'android')) {
      const object = isObject(data) ? data : { body: stringifyPushValue(data) };
      const converted = os === 'ios' ? apnsUserInfo(object) : fcmExtras(object);
      try {
        parts.push(String(await native.deliverPush(JSON.stringify(converted))));
      } catch (e) {
        errors.push(errorText(e));
      }
    } else if (!parts.length && !errors.length) {
      errors.push('No push handler and no native module: register rentgen.onPush(handler) or rebuild the app with rentgen-react-native linked');
    }
    const msg = parts.join(' + ') + (parts.length && errors.length ? '; ' : '') + errors.join('; ');
    this.connection.result('push.deliver', parts.length > 0 && !errors.length, msg);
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

function safeJSON(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch (e) {
    return String(value);
  }
}
