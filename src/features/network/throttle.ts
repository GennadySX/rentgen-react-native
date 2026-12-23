import type { Rule } from './rules';

const MAX_WAIT = 120000;

export function transferMs(bytes: number, kbps: number | undefined): number {
  if (!kbps || !(kbps > 0) || !(bytes > 0)) return 0;
  return Math.min(MAX_WAIT, Math.round((bytes * 8) / kbps));
}

export function isLost(rule: Rule, random: () => number = Math.random): boolean {
  return !!rule.loss && rule.loss > 0 && random() * 100 < rule.loss;
}

export function byteSize(value: unknown, text: string): number {
  const any: any = value;
  if (any && typeof any === 'object') {
    if (typeof any.byteLength === 'number') return any.byteLength;
    if (typeof any.size === 'number') return any.size;
  }
  return text.length;
}
