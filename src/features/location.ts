import type { Connection } from '../core/connection';
import { nativeModule } from '../core/device';
import { formatArg } from '../utils/serialize';

type Fix = { lat: number; lon: number; alt: number; acc: number; speed: number; course: number };

const finite = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

const errorText = (e: unknown) => (e && typeof (e as any).message === 'string' && (e as any).message ? (e as any).message : formatArg(e));

export function parseFix(message: any): Fix | null {
  const lat = finite(message && message.lat, NaN);
  const lon = finite(message && message.lon, NaN);
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return null;
  return {
    lat,
    lon,
    alt: finite(message.alt, 0),
    acc: Math.max(0.1, finite(message.acc, 5)),
    speed: finite(message.speed, -1),
    course: finite(message.course, -1),
  };
}

export class LocationSimulator {
  private readonly connection: Connection;
  private fix: Fix | null = null;
  private chain: Promise<void> = Promise.resolve();

  constructor(connection: Connection) {
    this.connection = connection;
  }

  get supported(): boolean {
    const native = nativeModule();
    return !!native && typeof native.locationSet === 'function';
  }

  install(): void {
    const native = nativeModule();
    if (native && typeof native.locationInstall === 'function') native.locationInstall();
  }

  send(): void {
    if (this.supported) this.report();
  }

  set(message: any): Promise<void> {
    const fix = parseFix(message);
    return this.run(async () => {
      if (!fix) throw new Error('Invalid coordinates');
      if (!this.supported) throw new Error('Rebuild the app with the new version of rentgen-react-native');
      const error = await nativeModule().locationSet(fix);
      if (error) throw new Error(String(error));
      this.fix = fix;
    });
  }

  clear(): Promise<void> {
    return this.run(async () => {
      this.fix = null;
      if (this.supported) await nativeModule().locationClear();
    });
  }

  private run(step: () => Promise<void>): Promise<void> {
    this.chain = this.chain.then(step).then(
      () => this.report(true),
      (e) => {
        this.fix = null;
        this.report(false, errorText(e));
      },
    );
    return this.chain;
  }

  private report(ok?: boolean, error?: string): void {
    const message: { t: string; [key: string]: unknown } = { t: 'location.status', supported: this.supported, active: !!this.fix };
    if (this.fix) {
      message.lat = this.fix.lat;
      message.lon = this.fix.lon;
    }
    if (ok !== undefined) message.ok = ok;
    if (error) message.error = error;
    this.connection.emit(message);
  }
}
