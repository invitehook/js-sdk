import { errorFromResponse, InvitehookError } from "./errors.js";
import { VERSION } from "./version.js";

export const DEFAULT_BASE_URL = "https://api.invitehook.com";
export const DEFAULT_TIMEOUT_MS = 10_000;
const REQUEST_ID_HEADER = "x-invitehook-request-id";

/** What every client accepts besides its key. */
export interface ClientOptions {
  /** API origin. Default `https://api.invitehook.com`; staging is `https://api.invitehook.dev`. */
  baseUrl?: string;
  /** Your own fetch (tests, proxies, instrumented clients). Default: the global `fetch`. */
  fetch?: typeof fetch;
  /** Abort a request after this many milliseconds. Default 10 000. `0` turns it off. */
  timeoutMs?: number;
}

/** Per-call options every method accepts as its last argument. */
export interface RequestOptions {
  /** Cancels the call, e.g. when a React component unmounts. */
  signal?: AbortSignal;
  /** Overrides the client's timeout for this call. */
  timeoutMs?: number;
}

export type Query = Record<string, string | number | boolean | null | undefined>;

export interface HttpRequest {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  query?: Query | undefined;
  body?: unknown;
  /** Safe to send again after a network error or a 5xx. */
  idempotent?: boolean;
  options?: RequestOptions | undefined;
}

export interface TransportConfig {
  key: string;
  baseUrl: string;
  fetch: typeof fetch;
  timeoutMs: number;
  /** Extra attempts after a network error, timeout or 5xx on an idempotent call. */
  maxRetries: number;
  /** Extra headers; in a browser the API's CORS allows only Authorization and Content-Type. */
  headers: Record<string, string>;
}

/** True in a browser main thread or worker; false in Node, Bun, Deno and Workers. */
export function isBrowser(): boolean {
  const g = globalThis as {
    window?: unknown; document?: unknown; importScripts?: unknown; navigator?: { userAgent?: string };
  };
  // Workers with a compatibility date before 2024-03-04 still define a stub importScripts.
  if (g.navigator?.userAgent === "Cloudflare-Workers") return false;
  return (typeof g.window === "object" && typeof g.document === "object") ||
    typeof g.importScripts === "function";
}

/** Reads an environment variable in Node, Bun and Deno; undefined anywhere else. */
export function readEnv(name: string): string | undefined {
  const g = globalThis as {
    process?: { env?: Record<string, string | undefined> };
    Deno?: { env?: { get(name: string): string | undefined } };
  };
  try {
    const value = g.process?.env?.[name] ?? g.Deno?.env?.get(name);
    return value === "" ? undefined : value;
  } catch {
    // Deno without --allow-env throws.
    return undefined;
  }
}

export function resolveFetch(custom: typeof fetch | undefined): typeof fetch {
  const impl = custom ?? (globalThis.fetch as typeof fetch | undefined);
  if (typeof impl !== "function") {
    throw new InvitehookError(
      "unknown",
      "No fetch implementation found. Use Node 20+, or pass { fetch } to the client.",
    );
  }
  // Calling a detached window.fetch throws "Illegal invocation" in browsers.
  return custom ? custom : impl.bind(globalThis);
}

export function normalizeBaseUrl(url: string | undefined): string {
  return (url ?? readEnv("INVITEHOOK_BASE_URL") ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
}

export function userAgentHeaders(): Record<string, string> {
  return isBrowser() ? {} : { "user-agent": `invitehook-js/${VERSION}` };
}

function buildUrl(base: string, path: string, query: Query | undefined): string {
  const url = new URL(base + path);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}

const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const onAbort = (): void => {
      clearTimeout(t);
      reject(signal?.reason);
    };
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });

/** Backoff before retry n (1-based): 300 ms, 600 ms, 1.2 s … with ±25% jitter. */
export function backoffMs(attempt: number): number {
  const base = 300 * 2 ** (attempt - 1);
  return Math.round(base * (0.75 + Math.random() * 0.5));
}

/**
 * Sends a request and returns the raw Response for 2xx; throws InvitehookError otherwise. The
 * timeout covers each attempt up to the response headers: the caller reads the body, under its
 * own `signal`. Use it for streams; requestJson for everything else.
 */
export function send(cfg: TransportConfig, req: HttpRequest): Promise<Response> {
  return withRetries(cfg, req, async (res) => res);
}

/**
 * Retries `attempt` for idempotent requests on network errors, timeouts and 5xx other than
 * misconfigured (a setting, not a blip).
 */
async function withRetries<T>(
  cfg: TransportConfig,
  req: HttpRequest,
  read: (res: Response) => Promise<T>,
): Promise<T> {
  const attempts = 1 + (req.idempotent ? Math.max(0, cfg.maxRetries) : 0);
  let lastError: InvitehookError | undefined;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (attempt > 1) await sleep(backoffMs(attempt - 1), req.options?.signal);
    try {
      return await sendOnce(cfg, req, read);
    } catch (err) {
      if (
        err instanceof InvitehookError &&
        (err.code === "network_error" || err.code === "timeout" ||
          (err.status >= 500 && err.code !== "misconfigured"))
      ) {
        lastError = err;
        continue;
      }
      throw err;
    }
  }
  throw lastError!;
}

/**
 * One attempt. The timeout and the caller's abort stay armed until `read` has finished with the
 * body, so a stalled body times out like a stalled connection, and a body that breaks off is a
 * network_error.
 */
async function sendOnce<T>(
  cfg: TransportConfig,
  req: HttpRequest,
  read: (res: Response) => Promise<T>,
): Promise<T> {
  const timeoutMs = req.options?.timeoutMs ?? cfg.timeoutMs;
  const outer = req.options?.signal;
  if (outer?.aborted) {
    throw outer.reason !== undefined ? outer.reason : new DOMException("Aborted", "AbortError");
  }
  const controller = new AbortController();
  const onAbort = (): void => controller.abort(outer?.reason);
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // Inside the try: reading cfg.key throws when no key is set, and the finally must still
    // clear the timer and the listener.
    const headers: Record<string, string> = {
      authorization: `Bearer ${cfg.key}`,
      accept: "application/json",
      ...cfg.headers,
    };
    let body: string | undefined;
    if (req.body !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(req.body);
    }
    outer?.addEventListener("abort", onAbort, { once: true });
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
    }
    const res = await cfg.fetch(buildUrl(cfg.baseUrl, req.path, req.query), {
      method: req.method,
      headers,
      body,
      signal: controller.signal,
    });
    // fetch errors the body when its signal aborts, but not every fetch does (polyfills,
    // mocks): race the read against the abort so a stalled body can't outlive the timeout.
    const aborted = new Promise<never>((_, reject) => {
      const stop = (): void => {
        res.body?.cancel().catch(() => {});
        reject(controller.signal.reason);
      };
      if (controller.signal.aborted) stop();
      else controller.signal.addEventListener("abort", stop, { once: true });
    });
    aborted.catch(() => {});
    if (!res.ok) {
      const errorBody = await Promise.race([readBody(res), aborted]);
      throw errorFromResponse(res.status, errorBody, res.headers.get(REQUEST_ID_HEADER));
    }
    return await Promise.race([read(res), aborted]);
  } catch (err) {
    if (err instanceof InvitehookError) throw err;
    if (timedOut) {
      throw new InvitehookError("timeout", `No answer from invitehook within ${timeoutMs} ms.`, {
        cause: err,
      });
    }
    // The caller's own abort propagates untouched, as fetch would.
    if (outer?.aborted) throw outer.reason !== undefined ? outer.reason : err;
    throw new InvitehookError("network_error", `Could not reach invitehook: ${String(err)}`, {
      cause: err,
    });
  } finally {
    if (timer) clearTimeout(timer);
    outer?.removeEventListener("abort", onAbort);
  }
}

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text().catch(() => "");
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Sends and parses a JSON body; undefined for 204. */
export async function requestJson<T>(cfg: TransportConfig, req: HttpRequest): Promise<T> {
  // The body is read inside the attempt (timed, retried); parsing happens after, so a body that
  // is not JSON fails as a SyntaxError, not as a network error.
  // Only 204 means "no body": an empty 200 fails the parse like any other non-JSON body.
  const text = await withRetries(cfg, req, (res) =>
    res.status === 204 ? Promise.resolve(null) : res.text());
  return (text === null ? undefined : JSON.parse(text)) as T;
}
