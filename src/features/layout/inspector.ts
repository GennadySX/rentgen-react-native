import type { Connection } from '../../core/connection';
import { nativeModule, reactNative } from '../../core/device';
import { g } from '../../utils/global';
import { onCommit } from '../../utils/react';
import { formatArg } from '../../utils/serialize';
import { FiberIds, buildTree, findNode, unionFrames } from './tree';
import type { Frame, HostRef, LayoutNode } from './tree';

const MEASURE_TIMEOUT_MS = 1500;
const MAX_MEASURED = 3000;

function publicInstance(stateNode: any): any {
  if (!stateNode) return null;
  if (stateNode.canonical && stateNode.canonical.publicInstance) return stateNode.canonical.publicInstance;
  if (stateNode.canonical && typeof stateNode.canonical.measureInWindow === 'function') return stateNode.canonical;
  return stateNode;
}

function measure(host: HostRef): Promise<void> {
  return new Promise((resolve) => {
    const instance = publicInstance(host.fiber.stateNode);
    if (!instance || typeof instance.measureInWindow !== 'function') {
      resolve();
      return;
    }
    try {
      instance.measureInWindow((x: number, y: number, width: number, height: number) => {
        if ([x, y, width, height].every((n) => typeof n === 'number' && isFinite(n))) {
          host.node.frame = [x, y, width, height].map((n) => Math.round(n * 10) / 10) as Frame;
        }
        resolve();
      });
    } catch (e) {
      resolve();
    }
  });
}

export class LayoutInspector {
  private readonly connection: Connection;
  private readonly ids = new FiberIds();
  private roots = new Set<any>();
  private last: LayoutNode | null = null;

  constructor(connection: Connection) {
    this.connection = connection;
  }

  attach(): void {
    onCommit((root) => {
      this.roots.add(root);
    });
  }

  async refresh(): Promise<void> {
    try {
      const RN = reactNative();
      const flatten = RN && RN.StyleSheet && typeof RN.StyleSheet.flatten === 'function'
        ? (style: unknown) => RN.StyleSheet.flatten(style)
        : (style: unknown) => style;
      const hosts: HostRef[] = [];
      const screens: LayoutNode[] = [];
      this.roots.forEach((root) => {
        if (!root || !root.current) return;
        screens.push(buildTree(root.current, this.ids, flatten, hosts));
      });
      const tree: LayoutNode = screens.length === 1 ? screens[0] : { id: 'root', name: 'Root', host: false, props: {}, children: screens.flatMap((s) => s.children) };
      const timeout = new Promise<void>((resolve) => g.setTimeout(resolve, MEASURE_TIMEOUT_MS));
      await Promise.race([Promise.all(hosts.slice(0, MAX_MEASURED).map(measure)), timeout]);
      unionFrames(tree);
      this.last = tree;
      const window = RN && RN.Dimensions ? RN.Dimensions.get('window') : null;
      this.connection.emit({
        t: 'layout',
        screen: window ? { width: window.width, height: window.height, scale: window.scale } : null,
        root: tree,
        nodes: hosts.length,
        ts: Date.now(),
        error: screens.length ? '' : 'No React root yet: call rentgen.connect() before AppRegistry.registerComponent',
      });
    } catch (e) {
      this.connection.emit({ t: 'layout', root: null, error: formatArg(e), ts: Date.now() });
    }
  }

  highlight(id: string | null): void {
    const native = nativeModule();
    if (!native || typeof native.highlight !== 'function') return;
    const node = id && this.last ? findNode(this.last, id) : null;
    try {
      if (node && node.frame) native.highlight(node.frame[0], node.frame[1], node.frame[2], node.frame[3]);
      else native.highlight(0, 0, 0, 0);
    } catch (e) {
    }
  }
}
