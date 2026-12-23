export type Rule = {
  id: string;
  enabled?: boolean;
  method?: string;
  url?: string;
  action: 'mock' | 'breakpoint' | 'delay' | 'fail';
  status?: number;
  headers?: Record<string, string>;
  body?: string;
  delayMs?: number;
  downKbps?: number;
  upKbps?: number;
  loss?: number;
  onRequest?: boolean;
  onResponse?: boolean;
  error?: string;
};

export function urlMatches(pattern: string | undefined, url: string): boolean {
  if (!pattern) return true;
  if (pattern.length > 2 && pattern[0] === '/' && pattern.lastIndexOf('/') > 0) {
    const end = pattern.lastIndexOf('/');
    const flags = pattern.slice(end + 1);
    if (/^[imsu]*$/.test(flags)) {
      try {
        return new RegExp(pattern.slice(1, end), flags).test(url);
      } catch (e) {
      }
    }
  }
  if (pattern.indexOf('*') !== -1) {
    const re = pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
    try {
      return new RegExp(re).test(url);
    } catch (e) {
      return false;
    }
  }
  return url.indexOf(pattern) !== -1;
}

export class Rules {
  private list: Rule[] = [];

  update(list: unknown): void {
    this.list = Array.isArray(list) ? list : [];
  }

  match(method: string, url: string): Rule | null {
    for (const rule of this.list) {
      if (rule.enabled === false) continue;
      if (rule.method && rule.method !== '*' && rule.method.toUpperCase() !== method.toUpperCase()) continue;
      if (!urlMatches(rule.url, url)) continue;
      return rule;
    }
    return null;
  }
}
