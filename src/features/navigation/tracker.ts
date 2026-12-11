import type { Connection } from '../../core/connection';
import { g } from '../../utils/global';
import { formatArg, toJSON } from '../../utils/serialize';

type Route = { key: string; name: string; params?: unknown; state?: NavState };
type NavState = { type?: string; index: number; routes: Route[] };

export type NavNode = { key: string; name: string; params: unknown; focused: boolean; navigator: string; children: NavNode[] };

export function navTree(state: NavState | undefined, focused: boolean): NavNode[] {
  if (!state || !Array.isArray(state.routes)) return [];
  return state.routes.map((route, i) => {
    const isFocused = focused && i === state.index;
    return {
      key: String(route.key),
      name: String(route.name),
      params: toJSON(route.params === undefined ? null : route.params, 4),
      focused: isFocused,
      navigator: String(state.type || 'stack'),
      children: navTree(route.state, isFocused),
    };
  });
}

export function focusedPath(state: NavState | undefined): string[] {
  const path: string[] = [];
  let current = state;
  while (current && Array.isArray(current.routes) && current.routes[current.index]) {
    const route: Route = current.routes[current.index];
    path.push(String(route.name));
    current = route.state;
  }
  return path;
}

export class NavigationTracker {
  private readonly connection: Connection;
  private ref: any = null;
  private unsubscribe: (() => void) | null = null;
  private lastPath = '';

  constructor(connection: Connection) {
    this.connection = connection;
  }

  track(ref: any): () => void {
    if (this.unsubscribe) this.unsubscribe();
    this.ref = ref;
    const container = ref && 'current' in ref && ref.current && typeof ref.current.addListener === 'function' ? () => ref.current : () => ref;
    const attach = () => {
      const nav = container();
      if (!nav || typeof nav.addListener !== 'function') return false;
      const off = nav.addListener('state', () => this.push('state'));
      this.unsubscribe = () => {
        if (typeof off === 'function') off();
      };
      this.push('ready');
      return true;
    };
    if (!attach()) {
      let tries = 0;
      const timer = g.setInterval(() => {
        if (attach() || ++tries > 60) g.clearInterval(timer);
      }, 500);
      this.unsubscribe = () => g.clearInterval(timer);
    }
    return () => {
      if (this.unsubscribe) this.unsubscribe();
      this.unsubscribe = null;
      this.ref = null;
    };
  }

  private navigation(): any {
    const ref = this.ref;
    if (!ref) return null;
    if (typeof ref.getRootState === 'function') return ref;
    if (ref.current && typeof ref.current.getRootState === 'function') return ref.current;
    return null;
  }

  push(reason = 'refresh'): void {
    const nav = this.navigation();
    if (!nav) {
      this.connection.emit({ t: 'nav', routes: [], path: [], error: 'Navigation is not tracked: call rentgen.trackNavigation(navigationRef)' });
      return;
    }
    let state: NavState | undefined;
    try {
      state = nav.getRootState();
    } catch (e) {
      state = undefined;
    }
    const path = focusedPath(state);
    const joined = path.join(' › ');
    const changed = joined !== this.lastPath;
    if (changed && reason === 'state') this.connection.emit({ t: 'nav.event', from: this.lastPath, to: joined, ts: Date.now() });
    this.lastPath = joined;
    this.connection.emit({ t: 'nav', routes: navTree(state, true), path, ts: Date.now() });
  }

  navigate(name: string, params: unknown): void {
    const nav = this.navigation();
    try {
      if (!nav) throw new Error('Navigation is not tracked');
      nav.navigate(name, params === undefined || params === '' ? undefined : params);
      this.connection.result('nav.navigate', true, name);
    } catch (e) {
      this.connection.result('nav.navigate', false, formatArg(e));
    }
  }

  back(): void {
    const nav = this.navigation();
    try {
      if (!nav) throw new Error('Navigation is not tracked');
      if (typeof nav.canGoBack === 'function' && !nav.canGoBack()) throw new Error('Nothing to go back to');
      nav.goBack();
      this.connection.result('nav.back', true, '');
    } catch (e) {
      this.connection.result('nav.back', false, formatArg(e));
    }
  }
}
