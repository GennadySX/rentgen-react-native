import type { Connection } from '../core/connection';
import { nativeModule } from '../core/device';

export class CrashReports {
  private readonly connection: Connection;

  constructor(connection: Connection) {
    this.connection = connection;
  }

  install(): void {
    const native = nativeModule();
    if (native && typeof native.crashInstall === 'function') native.crashInstall();
  }

  send(): void {
    const native = nativeModule();
    if (!native || typeof native.crashTake !== 'function') return;
    Promise.resolve(native.crashTake()).then(
      (text: unknown) => {
        const reports = JSON.parse(String(text || '[]'));
        if (Array.isArray(reports)) reports.forEach((report) => this.connection.emit(report));
      },
    ).catch(() => {});
  }
}
