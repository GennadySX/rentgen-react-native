import { toBase64 } from '../../core/secure';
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

export const BINARY_LIMIT = 256 * 1024;
const PROTOBUF_LIMIT = 1024 * 1024;

const mime = (type: string) => type.split(';')[0].trim().toLowerCase();

export function contentType(headers: Record<string, string>): string {
  const key = Object.keys(headers).find((name) => name.toLowerCase() === 'content-type');
  return key ? String(headers[key]) : '';
}

export function rawLimit(type: string): number {
  const name = mime(type);
  if (name.includes('protobuf') || name.endsWith('+proto') || (name.startsWith('application/grpc') && !name.includes('text') && !name.includes('json'))) return PROTOBUF_LIMIT;
  return name === '' || name === 'application/octet-stream' || name === 'binary/octet-stream' ? BINARY_LIMIT : 0;
}

export function bytesOf(value: unknown): Uint8Array | undefined {
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return undefined;
}

export function rawBody(value: unknown, headers: Record<string, string>): string | undefined {
  const bytes = bytesOf(value);
  return bytes && bytes.length > 0 && bytes.length <= rawLimit(contentType(headers)) ? toBase64(bytes) : undefined;
}
