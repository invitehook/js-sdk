// A scripted fetch: each call takes the next answer and records the request.
export function mockFetch(...answers) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    calls.push({
      url: new URL(url),
      method: init.method,
      headers,
      body: init.body === undefined ? undefined : JSON.parse(init.body),
      signal: init.signal,
    });
    const next = answers.length > 1 ? answers.shift() : answers[0];
    if (typeof next === "function") return next(url, init);
    if (next instanceof Error) throw next;
    return reply(next.status ?? 200, next.body, next.headers);
  };
  fn.calls = calls;
  return fn;
}

export function reply(status, body, headers = {}) {
  const text = body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body);
  return new Response(status === 204 ? null : text, {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

// Pretend to be a browser for the duration of fn.
export async function asBrowser(fn, href = "https://example.com/") {
  const store = new Map();
  const saved = {};
  const set = (k, v) => {
    saved[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  };
  set("window", {});
  set("document", {});
  set("location", new URL(href));
  set("localStorage", {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  });
  try {
    return await fn(store);
  } finally {
    for (const [k, d] of Object.entries(saved)) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
  }
}
