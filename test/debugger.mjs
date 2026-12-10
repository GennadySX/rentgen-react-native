import { WebSocketServer } from 'ws';

export async function startDebugger() {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((resolve) => server.once('listening', resolve));
  const inbox = [];
  const waiters = new Set();
  let socket = null;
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
    ws.on('message', (data) => {
      inbox.push(JSON.parse(String(data)));
      check();
    });
  });
  return {
    port: server.address().port,
    inbox,
    mark: () => inbox.length,
    send: (message) => socket.send(JSON.stringify(message)),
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
