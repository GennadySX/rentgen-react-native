import { g } from './global';

export function componentName(type: any): string {
  if (!type) return '';
  if (typeof type === 'string') return type;
  if (typeof type === 'function') return type.displayName || type.name || '';
  if (typeof type === 'object') {
    if (type.displayName) return type.displayName;
    if (type.render) return type.render.displayName || type.render.name || '';
    if (type.type) return componentName(type.type);
  }
  return '';
}

export function devtoolsHook(): any {
  let hook = g.__REACT_DEVTOOLS_GLOBAL_HOOK__;
  if (!hook) {
    let next = 0;
    hook = {
      supportsFiber: true,
      renderers: new Map(),
      inject(renderer: unknown) {
        next++;
        hook.renderers.set(next, renderer);
        return next;
      },
      onCommitFiberRoot() {},
      onCommitFiberUnmount() {},
      onPostCommitFiberRoot() {},
      checkDCE() {},
    };
    try {
      g.__REACT_DEVTOOLS_GLOBAL_HOOK__ = hook;
    } catch (e) {
      return null;
    }
  }
  return hook;
}

export function onCommit(listener: (root: any) => void): () => void {
  const hook = devtoolsHook();
  if (!hook) return () => {};
  const original = hook.onCommitFiberRoot;
  const wrapped = function (this: unknown, _id: unknown, root: any) {
    try {
      listener(root);
    } catch (e) {
    }
    if (typeof original === 'function') return original.apply(this, arguments as any);
    return undefined;
  };
  hook.onCommitFiberRoot = wrapped;
  return () => {
    if (hook.onCommitFiberRoot === wrapped) hook.onCommitFiberRoot = original;
  };
}
