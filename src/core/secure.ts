import { chacha20poly1305 } from '@noble/ciphers/chacha';
import { concatBytes } from '@noble/ciphers/utils';
import { ed25519, x25519 } from '@noble/curves/ed25519';
import { hkdf } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha2';
import { SECURE } from '../constants';
import { g } from '../utils/global';
import { decodeUtf8, encodeUtf8 } from '../utils/utf8';
import { nativeModule } from './device';

const PROTOCOL = 'rentgen-sec-v1';
const SKEW_MS = 86400000;
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function toBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? B64[n & 63] : '=';
  }
  return out;
}

export function fromBase64(text: string): Uint8Array {
  const clean = text.replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '');
  const out: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i++) {
    const v = B64.indexOf(clean[i]);
    if (v < 0) continue;
    buffer = (buffer << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 255);
    }
  }
  return new Uint8Array(out);
}

let fallbackCounter = 0;

export function randomBytes(count: number): Uint8Array {
  const out = new Uint8Array(count);
  const crypto = g.crypto;
  if (crypto && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(out);
    return out;
  }
  const native = nativeModule();
  if (native && typeof native.randomBytes === 'function') {
    try {
      const bytes = fromBase64(String(native.randomBytes(count)));
      if (bytes.length === count) return bytes;
    } catch (e) {
    }
  }
  let seed = encodeUtf8(String(Date.now()) + ':' + String(Math.random()) + ':' + String(fallbackCounter++));
  for (let i = 0; i < count; i += 32) {
    seed = sha256(concatBytes(seed, encodeUtf8(String(Math.random()))));
    out.set(seed.subarray(0, Math.min(32, count - i)), i);
  }
  return out;
}

function nonce(counter: number): Uint8Array {
  const out = new Uint8Array(12);
  let value = counter;
  for (let i = 11; i >= 4; i--) {
    out[i] = value % 256;
    value = Math.floor(value / 256);
  }
  return out;
}

function verifyToken(token: string, key: Uint8Array): any {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  try {
    if (!ed25519.verify(fromBase64(parts[1]), encodeUtf8(parts[0]), key)) return null;
    return JSON.parse(decodeUtf8(fromBase64(parts[0])));
  } catch (e) {
    return null;
  }
}

export class SecureSession {
  ready = false;
  plan = '';
  private readonly secret: Uint8Array;
  private readonly ephemeral: Uint8Array;
  private readonly salt: Uint8Array;
  private sendKey: Uint8Array | null = null;
  private recvKey: Uint8Array | null = null;
  private sent = 0;
  private received = 0;

  constructor(secret?: Uint8Array, salt?: Uint8Array) {
    this.secret = secret || randomBytes(32);
    this.ephemeral = x25519.getPublicKey(this.secret);
    this.salt = salt || randomBytes(16);
  }

  init(): string {
    return JSON.stringify({ t: 'sec.init', v: 1, epk: toBase64(this.ephemeral), n: toBase64(this.salt) });
  }

  accept(message: any): boolean {
    if (!message || message.t !== 'sec.cert' || typeof message.cert !== 'string' || typeof message.epk !== 'string' || typeof message.sig !== 'string') return false;
    const root = fromBase64(SECURE.rootKey);
    if (root.length !== 32) return false;
    const claims = verifyToken(message.cert, root);
    if (!claims || claims.typ !== 'rgcert' || typeof claims.pk !== 'string' || typeof claims.exp !== 'number' || claims.exp < Date.now() - SKEW_MS) return false;
    const device = fromBase64(claims.pk);
    const peer = fromBase64(message.epk);
    if (device.length !== 32 || peer.length !== 32) return false;
    const transcript = concatBytes(encodeUtf8(PROTOCOL), this.ephemeral, this.salt, peer, encodeUtf8(message.cert));
    try {
      if (!ed25519.verify(fromBase64(message.sig), transcript, device)) return false;
      const shared = x25519.getSharedSecret(this.secret, peer);
      const okm = hkdf(sha256, shared, this.salt, concatBytes(encodeUtf8(PROTOCOL), sha256(transcript)), 64);
      this.sendKey = okm.slice(0, 32);
      this.recvKey = okm.slice(32, 64);
    } catch (e) {
      return false;
    }
    this.plan = typeof claims.plan === 'string' ? claims.plan : '';
    this.ready = true;
    return true;
  }

  seal(text: string): string {
    const key = this.sendKey as Uint8Array;
    const sealed = chacha20poly1305(key, nonce(this.sent++)).encrypt(encodeUtf8(text));
    return JSON.stringify({ t: 'enc', c: toBase64(sealed) });
  }

  open(message: any): string | null {
    if (!this.recvKey || !message || message.t !== 'enc' || typeof message.c !== 'string') return null;
    try {
      const plain = chacha20poly1305(this.recvKey, nonce(this.received)).decrypt(fromBase64(message.c));
      this.received++;
      return decodeUtf8(plain);
    } catch (e) {
      return null;
    }
  }
}
