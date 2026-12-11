import type { Connection } from '../../core/connection';

export class Breakpoints {
  private readonly connection: Connection;
  private readonly pending = new Map<string, (answer: any) => void>();

  constructor(connection: Connection) {
    this.connection = connection;
  }

  pause(id: string, phase: string, payload: Record<string, unknown>): Promise<any> {
    return new Promise((resolve) => {
      if (!this.connection.open) {
        resolve({});
        return;
      }
      this.pending.set(id + ':' + phase, resolve);
      this.connection.emit({ t: 'bp.hit', id, phase, ...payload });
    });
  }

  resume(message: any): void {
    const key = String(message.id) + ':' + String(message.phase);
    const resume = this.pending.get(key);
    if (!resume) return;
    this.pending.delete(key);
    resume(message);
  }

  releaseAll(): void {
    const waiting = Array.from(this.pending.values());
    this.pending.clear();
    for (const resume of waiting) resume({});
  }
}
