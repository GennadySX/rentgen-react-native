export const backend = { calls: [], routes: new Map() };

export function route(method, url, status, body, headers = { 'Content-Type': 'application/json' }) {
  backend.routes.set(`${method} ${url}`, { status, body, headers });
}

export class FakeXHR extends EventTarget {
  readyState = 0;
  status = 0;
  statusText = '';
  responseText = '';
  response = '';
  responseType = '';
  responseURL = '';
  timeout = 0;
  withCredentials = false;
  #headers = {};
  #method = 'GET';
  #url = '';
  requestHeaders = {};

  open(method, url) {
    this.#method = method;
    this.#url = url;
    this.readyState = 1;
  }

  setRequestHeader(name, value) {
    this.requestHeaders[name] = value;
  }

  abort() {}

  getAllResponseHeaders() {
    return Object.entries(this.#headers).map(([k, v]) => `${k}: ${v}`).join('\r\n');
  }

  getResponseHeader(name) {
    const key = Object.keys(this.#headers).find((k) => k.toLowerCase() === name.toLowerCase());
    return key ? this.#headers[key] : null;
  }

  send(body) {
    backend.calls.push({ method: this.#method, url: this.#url, body, headers: this.requestHeaders });
    const found = backend.routes.get(`${this.#method} ${this.#url}`);
    setTimeout(() => {
      this.readyState = 4;
      if (!found) {
        this.dispatchEvent(new Event('error'));
        this.dispatchEvent(new Event('loadend'));
        return;
      }
      this.status = found.status;
      this.#headers = found.headers;
      this.responseURL = this.#url;
      this.responseText = found.body;
      this.response = this.responseType === 'json' ? JSON.parse(found.body) : found.body;
      this.dispatchEvent(new Event('readystatechange'));
      this.dispatchEvent(new Event('load'));
      this.dispatchEvent(new Event('loadend'));
    }, 5);
  }
}

export function request(method, url, body = null, headers = {}) {
  return new Promise((resolve) => {
    const x = new XMLHttpRequest();
    x.open(method, url, true);
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    let failed = '';
    x.addEventListener('error', () => { failed = 'error'; });
    x.addEventListener('loadend', () => resolve({ status: x.status, text: x.responseText, failed, header: (n) => x.getResponseHeader(n) }));
    x.send(body);
  });
}
