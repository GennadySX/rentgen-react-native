import { componentName, onCommit } from '../../utils/react';

export type RenderStat = { count: number; ms: number };

export class RenderProfiler {
  commits = 0;
  renderMs = 0;
  readonly renders = new Map<string, RenderStat>();

  reset(): void {
    this.commits = 0;
    this.renderMs = 0;
    this.renders.clear();
  }

  attach(): () => void {
    return onCommit((root) => this.onCommit(root));
  }

  top(limit: number): Array<{ name: string; count: number; ms: number }> {
    const list: Array<{ name: string; count: number; ms: number }> = [];
    this.renders.forEach((value, name) => list.push({ name, count: value.count, ms: Math.round(value.ms * 10) / 10 }));
    list.sort((a, b) => b.count - a.count);
    return list.slice(0, limit);
  }

  private onCommit(root: any): void {
    this.commits++;
    const current = root && root.current;
    if (!current) return;
    if (typeof current.actualDuration === 'number') this.renderMs += current.actualDuration;
    const stack: any[] = [current];
    let visited = 0;
    while (stack.length > 0 && visited < 20000) {
      const fiber = stack.pop();
      visited++;
      const prev = fiber.alternate;
      const tag = fiber.tag;
      if (tag === 0 || tag === 1 || tag === 11 || tag === 14 || tag === 15) {
        const flags = typeof fiber.flags === 'number' ? fiber.flags : fiber.effectTag;
        if (!prev || (flags & 1) === 1) {
          const name = componentName(fiber.type);
          if (name) {
            const stat = this.renders.get(name) || { count: 0, ms: 0 };
            stat.count++;
            if (typeof fiber.selfBaseDuration === 'number') stat.ms += fiber.selfBaseDuration;
            this.renders.set(name, stat);
          }
        }
      }
      if (prev && prev.child === fiber.child) continue;
      for (let child = fiber.child; child; child = child.sibling) stack.push(child);
    }
  }
}
