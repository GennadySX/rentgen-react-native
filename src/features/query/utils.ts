import { safeStringify } from '../../utils/serialize';

export const MAX_OPERATIONS = 200;
export const MAX_CACHE_ENTRIES = 200;

export function patchMethod(target: any, name: string, make: (original: (...args: any[]) => any) => (...args: any[]) => any): () => void {
  if (!target || typeof target[name] !== 'function') return () => {};
  const own = Object.prototype.hasOwnProperty.call(target, name);
  const original = target[name];
  const patched = make(original);
  try {
    target[name] = patched;
  } catch (e) {
    return () => {};
  }
  return () => {
    if (target[name] !== patched) return;
    if (own) target[name] = original;
    else delete target[name];
  };
}

export function hasValues(value: unknown): boolean {
  return !!value && typeof value === 'object' && Object.keys(value as object).length > 0;
}

export function operationTitle(name: string, variables: unknown): string {
  return hasValues(variables) ? name + ' ' + safeStringify(variables, 4, 300) : name;
}

export function documentName(document: any): string {
  const definitions = (document && document.definitions) || [];
  for (const definition of definitions) {
    if (definition.kind === 'OperationDefinition' && definition.name) return definition.name.value;
  }
  return '(anonymous)';
}
