import type { Connection } from '../../core/connection';
import { nativeModule, reactNative } from '../../core/device';
import { g } from '../../utils/global';
import { onCommit } from '../../utils/react';
import { formatArg } from '../../utils/serialize';
import { FiberIds, buildTree, cachedDetails, clearFrames, findNode, hostTag, leanDetails, shapeOf, unionFrames } from './tree';
import type { Details, Frame, HostRef, LayoutNode } from './tree';

const MEASURE_TIMEOUT_MS = 1500;
const MAX_MEASURED = 3000;
const CAPTURE_TIMEOUT_MS = 6000;
const LEAN_COOLDOWN = 3;
const FULL_COOLDOWN = 8;

type Built = { tree: LayoutNode; hosts: HostRef[]; roots: number; lean: boolean };
type Captured = {
  screen?: { width: number; height: number; scale: number };
  rect?: Frame;
  image?: string;
  nodes?: unknown[][];
  images?: Record<string, string>;
  dir?: string;
  error?: string;
};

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
  private built: Built | null = null;
  private dirty = true;
  private capturing = false;
  private nextTree = 0;
  private nextFull = 0;
  private fullWanted = false;
  private sentTree = '';
  private sentShape = '';
  private fibers = new Map<string, any>();
  private fullDetails: Details | null = null;

  constructor(connection: Connection) {
    this.connection = connection;
  }

  attach(): void {
    onCommit((root) => {
      this.roots.add(root);
      this.dirty = true;
    });
  }

  reset(): void {
    this.sentTree = '';
    this.sentShape = '';
    this.dirty = true;
    this.nextTree = 0;
    this.nextFull = 0;
  }

  async refresh(message: any = {}): Promise<void> {
    try {
      const built = this.build(message.lean === true);
      const { tree, hosts } = built;
      await this.measure(hosts);
      unionFrames(tree);
      this.last = tree;
      this.emitTree(built, true);
    } catch (e) {
      this.connection.emit({ t: 'layout', root: null, error: formatArg(e), ts: Date.now() });
    }
  }

  async capture(message: any): Promise<void> {
    const id = message.id;
    const native = nativeModule();
    if (this.capturing || !native || typeof native.captureLayout !== 'function') {
      this.connection.emit({ t: 'layout.frame', id, error: this.capturing ? 'busy' : 'unsupported', ts: Date.now() });
      return;
    }
    this.capturing = true;
    try {
      const forced = !!message.reset || !this.built;
      const full = !forced && message.lean !== true && this.fullWanted && Date.now() >= this.nextFull;
      let fresh = false;
      let spent = 0;
      if (forced || full || (this.dirty && Date.now() >= this.nextTree)) {
        const started = Date.now();
        this.dirty = false;
        this.fullWanted = !full;
        this.built = this.build(!full);
        spent = Date.now() - started;
        fresh = true;
      }
      const built = this.built as Built;
      const { tree, hosts } = built;
      const byTag = new Map<number, LayoutNode>();
      for (const host of hosts) {
        const tag = hostTag(host.fiber.stateNode);
        if (tag) byTag.set(tag, host.node);
      }
      const captured: Captured = await Promise.race([
        native.captureLayout({
          tags: Array.from(byTag.keys()),
          layers: !!message.layers,
          reset: !!message.reset,
          files: !!message.files,
          scale: Number(message.scale) || 1,
        }),
        new Promise<Captured>((resolve) => g.setTimeout(() => resolve({ error: 'timeout' }), CAPTURE_TIMEOUT_MS)),
      ]);
      if (captured.error) {
        if (fresh) this.reset();
        this.connection.emit({ t: 'layout.frame', id, error: captured.error, ts: Date.now() });
        return;
      }
      clearFrames(tree);
      const order: string[] = [];
      const layers: Record<string, string> = {};
      for (const [tag, x, y, width, height, image] of captured.nodes || []) {
        const node = byTag.get(tag as number);
        if (!node) continue;
        node.frame = [x, y, width, height] as Frame;
        order.push(node.id);
        if (typeof image === 'string' && image) layers[node.id] = image;
      }
      await this.measure(hosts.filter((host) => !host.node.frame));
      const frames: Record<string, Frame> = {};
      for (const { node } of hosts) if (node.frame) frames[node.id] = node.frame;
      unionFrames(tree);
      this.last = tree;
      if (fresh) {
        const started = Date.now();
        this.emitTree(built, forced);
        const now = Date.now();
        spent += now - started;
        this.nextTree = now + spent * LEAN_COOLDOWN;
        if (full) this.nextFull = now + spent * FULL_COOLDOWN;
      }
      this.connection.emit({
        t: 'layout.frame',
        id,
        screen: captured.screen || null,
        rect: captured.rect || null,
        image: captured.image || '',
        order,
        frames,
        layers,
        images: captured.images || {},
        dir: captured.dir || '',
        ts: Date.now(),
      });
    } catch (e) {
      this.connection.emit({ t: 'layout.frame', id, error: formatArg(e), ts: Date.now() });
    } finally {
      this.capturing = false;
    }
  }

  details(id: string): void {
    const fiber = this.fibers.get(id);
    if (!fiber) return;
    const { props, style } = this.summaries()(fiber);
    this.connection.emit({ t: 'layout.props', id, props, style: style === undefined ? null : style, ts: Date.now() });
  }

  private summaries(): Details {
    if (!this.fullDetails) {
      const RN = reactNative();
      this.fullDetails = cachedDetails(RN && RN.StyleSheet && typeof RN.StyleSheet.flatten === 'function'
        ? (style: unknown) => RN.StyleSheet.flatten(style)
        : (style: unknown) => style);
    }
    return this.fullDetails;
  }

  private build(lean: boolean): Built {
    const details = lean ? leanDetails : this.summaries();
    const fibers = new Map<string, any>();
    const hosts: HostRef[] = [];
    const screens: LayoutNode[] = [];
    this.roots.forEach((root) => {
      if (!root || !root.current) return;
      screens.push(buildTree(root.current, this.ids, details, hosts, fibers));
    });
    const tree: LayoutNode = screens.length === 1 ? screens[0] : { id: 'root', name: 'Root', host: false, props: {}, children: screens.flatMap((s) => s.children) };
    this.fibers = fibers;
    return { tree, hosts, roots: screens.length, lean };
  }

  private async measure(hosts: HostRef[]): Promise<void> {
    if (!hosts.length) return;
    const timeout = new Promise<void>((resolve) => g.setTimeout(resolve, MEASURE_TIMEOUT_MS));
    await Promise.race([Promise.all(hosts.slice(0, MAX_MEASURED).map(measure)), timeout]);
  }

  private emitTree({ tree, hosts, roots, lean }: Built, force: boolean): void {
    const shape = shapeOf(tree);
    if (lean) {
      if (!force && shape === this.sentShape) return;
      this.sentTree = '';
    } else {
      const signature = JSON.stringify(tree, (key, value) => (key === 'frame' ? undefined : value));
      if (!force && signature === this.sentTree) return;
      this.sentTree = signature;
    }
    this.sentShape = shape;
    const RN = reactNative();
    const window = RN && RN.Dimensions ? RN.Dimensions.get('window') : null;
    this.connection.emit({
      t: 'layout',
      screen: window ? { width: window.width, height: window.height, scale: window.scale } : null,
      root: tree,
      nodes: hosts.length,
      lean,
      ts: Date.now(),
      error: roots ? '' : 'No React root yet: call rentgen.connect() before AppRegistry.registerComponent',
    });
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
