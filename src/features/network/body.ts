import { g } from '../../utils/global';
import { safeStringify } from '../../utils/serialize';

export function clipText(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) + '\n… [' + (text.length - max) + ' more]' : text;
}

export function bodyToString(body: unknown, max: number): string {
  if (body === null || body === undefined) return '';
  if (typeof body === 'string') return clipText(body, max);
  const anyBody: any = body;
  if (typeof g.FormData !== 'undefined' && anyBody instanceof g.FormData) {
    try {
      const parts: any[] = typeof anyBody.getParts === 'function' ? anyBody.getParts() : [];
      return clipText(
        parts
          .map((p) => (p.fieldName || p.name || '?') + '=' + (p.string !== undefined ? p.string : '[file ' + (p.uri || p.name || '') + ']'))
          .join('\n'),
        max,
      );
    } catch (e) {
      return '[FormData]';
    }
  }
  if (typeof g.URLSearchParams !== 'undefined' && anyBody instanceof g.URLSearchParams) return clipText(String(anyBody), max);
  if (typeof g.Blob !== 'undefined' && anyBody instanceof g.Blob) return '[Blob ' + anyBody.size + ' bytes]';
  if (typeof ArrayBuffer !== 'undefined' && (anyBody instanceof ArrayBuffer || ArrayBuffer.isView(anyBody))) {
    return '[Binary ' + anyBody.byteLength + ' bytes]';
  }
  return clipText(safeStringify(body, 6, max), max);
}
