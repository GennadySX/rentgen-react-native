const MAX_VISIT = 20000;

export type FiberMatch = { fiber: any; handler: (...args: any[]) => unknown };

function props(fiber: any): any {
  return fiber && fiber.memoizedProps && typeof fiber.memoizedProps === 'object' ? fiber.memoizedProps : null;
}

export function findByTestID(roots: Iterable<any>, testID: string): any[] {
  const found: any[] = [];
  let visited = 0;
  for (const root of roots) {
    const start = root && root.current ? root.current.child : null;
    const stack: any[] = start ? [start] : [];
    while (stack.length && visited < MAX_VISIT) {
      const fiber = stack.pop();
      visited++;
      const p = props(fiber);
      if (p && p.testID === testID) found.push(fiber);
      if (fiber.sibling) stack.push(fiber.sibling);
      if (fiber.child) stack.push(fiber.child);
    }
  }
  return found;
}

function own(fiber: any, name: string): FiberMatch | null {
  const p = props(fiber);
  return p && typeof p[name] === 'function' ? { fiber, handler: p[name] } : null;
}

function below(fiber: any, name: string, depth: number): FiberMatch | null {
  for (let child = fiber ? fiber.child : null; child; child = child.sibling) {
    const hit = own(child, name) || (depth > 0 ? below(child, name, depth - 1) : null);
    if (hit) return hit;
  }
  return null;
}

export function findHandler(fibers: any[], name: string): FiberMatch | null {
  for (const fiber of fibers) {
    const hit = own(fiber, name);
    if (hit) return hit;
  }
  for (const fiber of fibers) {
    const hit = below(fiber, name, 12);
    if (hit) return hit;
  }
  for (const fiber of fibers) {
    let parent = fiber.return;
    for (let i = 0; parent && i < 12; i++, parent = parent.return) {
      const hit = own(parent, name);
      if (hit) return hit;
    }
  }
  return null;
}
