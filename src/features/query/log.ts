import type { QueryEntry } from './types';

export class OperationLog {
  private readonly items = new Map<string, QueryEntry>();
  private readonly limit: number;
  private readonly changed: () => void;
  private counter = 0;

  constructor(limit: number, changed: () => void) {
    this.limit = limit;
    this.changed = changed;
  }

  nextId(name: string): string {
    this.counter += 1;
    return name + '#' + this.counter;
  }

  get(id: string): QueryEntry | undefined {
    return this.items.get(id);
  }

  put(id: string, patch: Partial<QueryEntry>): void {
    const before = this.items.get(id);
    this.items.set(id, { status: 'pending', fetchStatus: 'idle', ...before, ...patch, id });
    if (!before) this.trim();
    this.changed();
  }

  remove(id: string): void {
    if (this.items.delete(id)) this.changed();
  }

  list(): QueryEntry[] {
    return Array.from(this.items.values());
  }

  private trim(): void {
    if (this.items.size <= this.limit) return;
    for (const [id, item] of this.items) {
      if (item.fetchStatus === 'fetching' || (item.observers || 0) > 0) continue;
      this.items.delete(id);
      if (this.items.size <= this.limit) return;
    }
  }
}
