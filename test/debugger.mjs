import { WebSocketServer } from 'ws';
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const vectors = JSON.parse(readFileSync(new URL('./secure-v1-vectors.json', import.meta.url), 'utf8'));
const constants = await import('../src/constants.ts');
constants.SECURE.rootKey = vectors.rootPublicKey;

const PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');
const XSPKI = Buffer.from('302a300506032b656e032100', 'hex');
const edKey = (seed) => createPrivateKey({ key: Buffer.concat([PKCS8, Buffer.from(seed, 'base64')]), format: 'der', type: 'pkcs8' });
const raw = (key) => (key.type === 'public' ? key : createPublicKey(key)).export({ type: 'spki', format: 'der' }).subarray(-32);
const b64url = (b) => Buffer.from(b).toString('base64url');

export function makeCert(rootSeed, devicePublic, claims = {}) {
  const body = b64url(JSON.stringify({ v: 1, typ: 'rgcert', pk: devicePublic, plan: 'free', platform: 'macos', iat: Date.now(), exp: Date.now() + 86400000 * 90, ...claims }));
  return body + '.' + b64url(sign(null, Buffer.from(body), edKey(rootSeed)));
}

const nonceFor = (n) => { const b = Buffer.alloc(12); b.writeBigUInt64BE(BigInt(n), 4); return b; };

function desktop(ws, options) {
  const device = edKey(options.deviceSeed ?? vectors.deviceSeed);
  const cert = options.cert ?? makeCert(options.rootSeed ?? Buffer.alloc(32, 1).toString('base64'), raw(device).toString('base64'));
  const state = { ready: false, sent: 0, received: 0, send: null, recv: null };
  state.handle = (data, deliver) => {
    const m = JSON.parse(String(data));
    if (!state.ready) {
      if (m.t !== 'sec.init') { deliver(m); return; }
      state.init = m;
      if (options.silent) return;
      const eph = generateKeyPairSync('x25519');
      const epk = raw(eph.publicKey);
      const sdkEpk = Buffer.from(m.epk, 'base64');
      const salt = Buffer.from(m.n, 'base64');
      const script = Buffer.concat([Buffer.from('rentgen-sec-v1'), sdkEpk, salt, epk, Buffer.from(cert)]);
      const sig = sign(null, script, options.signer ?? device);
      const shared = diffieHellman({ privateKey: eph.privateKey, publicKey: createPublicKey({ key: Buffer.concat([XSPKI, sdkEpk]), format: 'der', type: 'spki' }) });
      const okm = Buffer.from(hkdfSync('sha256', shared, salt, Buffer.concat([Buffer.from('rentgen-sec-v1'), createHash('sha256').update(script).digest()]), 64));
      state.recv = okm.subarray(0, 32);
      state.send = okm.subarray(32, 64);
      state.ready = true;
      ws.send(JSON.stringify({ t: 'sec.cert', v: 1, cert, epk: epk.toString('base64'), sig: sig.toString('base64') }));
      return;
    }
    if (m.t !== 'enc') { deliver({ t: '__plain', m }); return; }
    const data2 = Buffer.from(m.c, 'base64');
    const d = createDecipheriv('chacha20-poly1305', state.recv, nonceFor(state.received++), { authTagLength: 16 });
    d.setAuthTag(data2.subarray(-16));
    deliver(JSON.parse(Buffer.concat([d.update(data2.subarray(0, -16)), d.final()]).toString('utf8')));
  };
  state.seal = (message) => {
    const c = createCipheriv('chacha20-poly1305', state.send, nonceFor(state.sent++), { authTagLength: 16 });
    const body = Buffer.concat([c.update(JSON.stringify(message), 'utf8'), c.final(), c.getAuthTag()]);
    return JSON.stringify({ t: 'enc', c: body.toString('base64') });
  };
  return state;
}

export async function startDebugger(options = {}) {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((resolve) => server.once('listening', resolve));
  const inbox = [];
  const waiters = new Set();
  let socket = null;
  let session = null;
  const inits = [];
  const check = () => {
    for (const w of waiters) {
      const found = inbox.find((m, i) => i >= w.from && w.match(m));
      if (found) {
        waiters.delete(w);
        clearTimeout(w.timer);
        w.resolve(found);
      }
    }
  };
  server.on('connection', (ws) => {
    socket = ws;
    session = desktop(ws, options);
    ws.on('message', (data) => {
      session.handle(data, (m) => {
        inbox.push(m);
        check();
      });
      if (session.init && !inits.includes(session.init)) inits.push(session.init);
    });
  });
  return {
    port: server.address().port,
    inbox,
    mark: () => inbox.length,
    send: (message) => socket.send(session.seal(message)),
    sendPlain: (message) => socket.send(JSON.stringify(message)),
    inits,
    connected: () => socket !== null,
    next(match, from = 0, ms = 3000) {
      return new Promise((resolve, reject) => {
        const w = { match, from, resolve, timer: setTimeout(() => {
          waiters.delete(w);
          reject(new Error(`timed out waiting for a message; last: ${JSON.stringify(inbox.slice(-5))}`));
        }, ms) };
        waiters.add(w);
        check();
      });
    },
    close: () => new Promise((resolve) => {
      for (const c of server.clients) c.terminate();
      server.close(() => resolve());
    }),
  };
}

export const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
