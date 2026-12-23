import type { Connection } from '../core/connection';
import { nativeModule, reactNative } from '../core/device';
import type { Message } from '../types';
import { g } from '../utils/global';
import { formatArg } from '../utils/serialize';

const INTERVAL_MS = 2000;
const FIRST_MS = 200;
const STEPS = ['ping', 'down', 'up'];
const NO_NATIVE = 'Native module RentgenNative is not linked or is old: rebuild the app after installing rentgen-react-native';

export class DeviceMonitor {
  private readonly connection: Connection;
  private timer: unknown = null;
  private first: unknown = null;
  private measuring = false;

  constructor(connection: Connection) {
    this.connection = connection;
  }

  start(): void {
    this.stop();
    const native = nativeModule();
    if (native && typeof native.deviceStart === 'function') native.deviceStart();
    this.first = g.setTimeout(() => this.send(), FIRST_MS);
    this.timer = g.setInterval(() => this.send(), INTERVAL_MS);
  }

  stop(): void {
    if (this.timer === null) return;
    g.clearTimeout(this.first);
    g.clearInterval(this.timer);
    this.timer = null;
    const native = nativeModule();
    if (native && typeof native.deviceStop === 'function') native.deviceStop();
  }

  async speed(): Promise<void> {
    if (this.measuring) return;
    this.measuring = true;
    const result: Message = { t: 'device.speed' };
    try {
      const native = nativeModule();
      if (!native || typeof native.speedMeasure !== 'function') throw new Error(NO_NATIVE);
      for (const step of STEPS) {
        this.connection.emit({ ...result, step });
        result[step] = await native.speedMeasure(step);
      }
      this.connection.emit({ ...result, step: 'done' });
    } catch (e) {
      this.connection.emit({ ...result, step: 'failed', error: e instanceof Error ? e.message : formatArg(e) });
    } finally {
      this.measuring = false;
    }
  }

  private send(): void {
    const native = nativeModule();
    if (!native || typeof native.deviceInfo !== 'function') {
      this.emit({ ...this.basics(), error: NO_NATIVE });
      return;
    }
    Promise.resolve()
      .then(() => native.deviceInfo())
      .then((info: any) => this.emit(info))
      .catch((e: unknown) => this.emit({ ...this.basics(), error: formatArg(e) }));
  }

  private emit(info: Message): void {
    if (this.timer !== null) this.connection.emit({ ...info, t: 'device.info', ts: Date.now() });
  }

  private basics(): Message {
    const out: Message = {};
    try {
      const RN = reactNative();
      const constants = (RN && RN.Platform && RN.Platform.constants) || {};
      if (constants.Manufacturer) out.manufacturer = constants.Manufacturer;
      if (constants.Model) out.model = constants.Model;
      const screen = RN && RN.Dimensions ? RN.Dimensions.get('screen') : null;
      if (screen) {
        const scale = screen.scale || 1;
        out.screen = { width: Math.round(screen.width * scale), height: Math.round(screen.height * scale), scale };
      }
    } catch (e) {
    }
    return out;
  }
}
