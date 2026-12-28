import { componentName } from '../../utils/react';
import { toJSON } from '../../utils/serialize';

export type Frame = [number, number, number, number];

export type LayoutNode = {
  id: string;
  name: string;
  host: boolean;
  props: Record<string, unknown>;
  style?: unknown;
  text?: string;
  frame?: Frame;
  children: LayoutNode[];
};

const FUNCTION = 0;
const CLASS = 1;
const HOST_COMPONENT = 5;
const HOST_TEXT = 6;
const FORWARD_REF = 11;
const MEMO = 14;
const SIMPLE_MEMO = 15;
const COMPOSITE = new Set([FUNCTION, CLASS, FORWARD_REF, MEMO, SIMPLE_MEMO]);
const MAX_NODES = 5000;
const MAX_STRING = 200;

export function summarizeProp(value: unknown): unknown {
  if (typeof value === 'function') return 'ƒ ' + ((value as any).name || 'anonymous') + '()';
  if (typeof value === 'string') return value.length > MAX_STRING ? value.slice(0, MAX_STRING) + '…' : value;
  if (value && typeof value === 'object' && ('$$typeof' in (value as object))) return '<' + componentName((value as any).type) + ' />';
  return toJSON(value, 2);
}

export function summarizeProps(props: any, flatten: (style: unknown) => unknown): { props: Record<string, unknown>; style?: unknown } {
  const out: Record<string, unknown> = {};
  let style: unknown;
  if (!props || typeof props !== 'object') return { props: out };
  for (const key of Object.keys(props)) {
    if (key === 'children') continue;
    if (key === 'style') {
      try {
        style = toJSON(flatten(props.style), 3);
      } catch (e) {
        style = toJSON(props.style, 3);
      }
      continue;
    }
    out[key] = summarizeProp(props[key]);
  }
  return { props: out, style };
}

export class FiberIds {
  private readonly ids = new WeakMap<object, string>();
  private next = 0;

  of(fiber: any): string {
    const known = this.ids.get(fiber) || (fiber.alternate ? this.ids.get(fiber.alternate) : undefined);
    if (known) {
      this.ids.set(fiber, known);
      return known;
    }
    const id = String(++this.next);
    this.ids.set(fiber, id);
    return id;
  }
}

export type Summary = { props: Record<string, unknown>; style?: unknown };

export type Details = (fiber: any) => Summary;

export function leanDetails(fiber: any): Summary {
  const testID = fiber.memoizedProps && fiber.memoizedProps.testID;
  return { props: typeof testID === 'string' ? { testID: summarizeProp(testID) } : {} };
}

export function cachedDetails(flatten: (style: unknown) => unknown): Details {
  const cache = new WeakMap<object, Summary>();
  return (fiber) => {
    const source = fiber.memoizedProps;
    if (!source || typeof source !== 'object') return { props: {} };
    let known = cache.get(source);
    if (!known) {
      known = summarizeProps(source, flatten);
      cache.set(source, known);
    }
    return known;
  };
}

export function shapeOf(root: LayoutNode): string {
  const out: string[] = [];
  const walk = (node: LayoutNode) => {
    out.push(node.id, node.name, node.text || '', String(node.props.testID || ''), String(node.children.length));
    node.children.forEach(walk);
  };
  walk(root);
  return out.join('\u0001');
}

export type HostRef = { node: LayoutNode; fiber: any };

export function buildTree(rootFiber: any, ids: FiberIds, details: Details, hosts: HostRef[], fibers: Map<string, any>): LayoutNode {
  const root: LayoutNode = { id: 'root', name: 'Root', host: false, props: {}, children: [] };
  let count = 0;
  const walk = (fiber: any, parent: LayoutNode, depth: number) => {
    for (let child = fiber; child; child = child.sibling) {
      if (count >= MAX_NODES) return;
      let target = parent;
      const tag = child.tag;
      if (COMPOSITE.has(tag) || tag === HOST_COMPONENT) {
        const name = componentName(child.type) || (tag === HOST_COMPONENT ? 'Host' : 'Anonymous');
        const { props, style } = details(child);
        const node: LayoutNode = { id: ids.of(child), name, host: tag === HOST_COMPONENT, props, children: [] };
        if (style !== undefined) node.style = style;
        parent.children.push(node);
        fibers.set(node.id, child);
        count++;
        if (tag === HOST_COMPONENT) hosts.push({ node, fiber: child });
        target = node;
      } else if (tag === HOST_TEXT && typeof child.memoizedProps === 'string') {
        const text = child.memoizedProps.trim();
        if (text) parent.text = ((parent.text ? parent.text + ' ' : '') + text).slice(0, MAX_STRING);
      }
      if (child.child && depth < 400) walk(child.child, target, depth + 1);
    }
  };
  if (rootFiber && rootFiber.child) walk(rootFiber.child, root, 0);
  return root;
}

export function unionFrames(node: LayoutNode): Frame | undefined {
  let box: Frame | undefined = node.frame;
  for (const child of node.children) {
    const f = unionFrames(child);
    if (!f) continue;
    if (!box) {
      box = f;
    } else if (!node.host) {
      const x = Math.min(box[0], f[0]);
      const y = Math.min(box[1], f[1]);
      const r = Math.max(box[0] + box[2], f[0] + f[2]);
      const b = Math.max(box[1] + box[3], f[1] + f[3]);
      box = [x, y, r - x, b - y];
    }
  }
  if (!node.host && box) node.frame = box;
  return node.frame || box;
}

export function findNode(node: LayoutNode, id: string): LayoutNode | null {
  if (node.id === id) return node;
  for (const child of node.children) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

export function hostTag(stateNode: any): number {
  if (!stateNode) return 0;
  const canonical = stateNode.canonical;
  const tag = canonical
    ? canonical.nativeTag || canonical._nativeTag || canonical.__nativeTag || (canonical.publicInstance && canonical.publicInstance.__nativeTag)
    : stateNode._nativeTag || stateNode.__nativeTag;
  return typeof tag === 'number' ? tag : 0;
}

export function clearFrames(node: LayoutNode): void {
  delete node.frame;
  node.children.forEach(clearFrames);
}
