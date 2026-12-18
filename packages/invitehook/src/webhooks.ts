/**
 * Receiving invitehook's webhooks: check the secret, parse a typed event, dispatch by type.
 *
 * invitehook sends `Authorization: Bearer <webhook_secret>` with every delivery (no HMAC), and
 * retries anything but a 2xx after 5, 10, 20 and 40 s, repeating the same `event_id`.
 *
 * @module
 */
import { readEnv } from "./core.js";
import { InvitehookError } from "./errors.js";
import type { EventOf, WebhookEvent, WebhookEventType } from "./types.js";

/** One secret, or several while you rotate (old and new both pass). */
export type WebhookSecret = string | readonly string[];

/** Headers as a Fetch `Headers`, or a plain object as Node's `req.headers` gives them. */
export type HeadersLike = Headers | Record<string, string | string[] | undefined>;

/** A delivery outside the Fetch API (Express, Fastify, Koa, Node's http). */
export interface RawWebhook {
  headers: HeadersLike;
  /** The raw body (string or bytes), or the already-parsed JSON object (e.g. from `express.json()`). */
  body: string | Uint8Array | object;
}

const encoder = new TextEncoder();

async function digest(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
}

/** Compares two strings in time independent of where they first differ. */
async function sameText(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i]! ^ y[i]!;
  return diff === 0;
}

function header(headers: HeadersLike, name: string): string | null {
  if (typeof (headers as Headers).get === "function") return (headers as Headers).get(name);
  const record = headers as Record<string, string | string[] | undefined>;
  const value = record[name] ?? record[Object.keys(record).find((k) => k.toLowerCase() === name) ?? ""];
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}

function resolveSecrets(secret: WebhookSecret | undefined): string[] {
  const list = secret === undefined
    ? [readEnv("INVITEHOOK_WEBHOOK_SECRET")].filter((s): s is string => !!s)
    : typeof secret === "string" ? [secret] : [...secret];
  if (list.length === 0 || list.some((s) => !s)) {
    throw new InvitehookError(
      "invalid_key",
      "Missing webhook secret. Pass it, or set INVITEHOOK_WEBHOOK_SECRET: it is the value in the console's Settings → Webhooks.",
    );
  }
  return list;
}

/** True when the Authorization header carries one of the secrets. */
export async function isAuthentic(headers: HeadersLike, secret?: WebhookSecret): Promise<boolean> {
  const secrets = resolveSecrets(secret);
  const auth = header(headers, "authorization") ?? "";
  // Compare against every secret, always, so timing doesn't tell which one matched.
  const results = await Promise.all(secrets.map((s) => sameText(auth, `Bearer ${s}`)));
  return results.some(Boolean);
}

function parseEvent(body: string | Uint8Array | object): WebhookEvent {
  let value: unknown = body;
  try {
    if (typeof body === "string") value = JSON.parse(body);
    else if (body instanceof Uint8Array) value = JSON.parse(new TextDecoder().decode(body));
  } catch (err) {
    throw new InvitehookError("invalid_payload", "The webhook body is not JSON.", { status: 400, cause: err });
  }
  const event = value as Partial<WebhookEvent> | null;
  if (
    !event || typeof event !== "object" ||
    typeof event.event_id !== "string" || typeof event.event_type !== "string" ||
    typeof event.data !== "object" || event.data === null
  ) {
    throw new InvitehookError("invalid_payload", "The webhook body is not an invitehook event.", { status: 400 });
  }
  return event as WebhookEvent;
}

/**
 * Checks a delivery and returns its event, typed by `event_type`. Throws `InvitehookError` with
 * code `invalid_signature` (answer 401) or `invalid_payload` (answer 400).
 *
 * ```ts
 * // Fetch-style (Next.js route handlers, Hono, Workers, Bun, Deno)
 * const event = await verifyWebhook(request, process.env.INVITEHOOK_WEBHOOK_SECRET);
 * // Express: app.post("/hooks", express.json(), …)
 * const event = await verifyWebhook({ headers: req.headers, body: req.body }, secret);
 * ```
 */
export async function verifyWebhook(input: Request | RawWebhook, secret?: WebhookSecret): Promise<WebhookEvent> {
  const isRequest = typeof (input as Request).text === "function" && "method" in input;
  const headers = isRequest ? (input as Request).headers : (input as RawWebhook).headers;
  if (!(await isAuthentic(headers, secret))) {
    throw new InvitehookError(
      "invalid_signature",
      "The webhook's Authorization header doesn't match your webhook secret.",
      { status: 401 },
    );
  }
  const body = isRequest ? await (input as Request).text() : (input as RawWebhook).body;
  return parseEvent(body);
}

/** Your code for each event type; any you leave out is acknowledged and ignored. */
export type WebhookHandlers = {
  [T in WebhookEventType]?: (event: EventOf<T>) => unknown | Promise<unknown>;
};

export interface WebhookHandlerOptions {
  /** Default: `INVITEHOOK_WEBHOOK_SECRET`. Pass an array while rotating. */
  secret?: WebhookSecret;
  /** Per event type. Throw to make invitehook retry the delivery. */
  on?: WebhookHandlers;
  /** Runs for every event, before the per-type handler. */
  onEvent?: (event: WebhookEvent) => unknown | Promise<unknown>;
  /**
   * Delivery is at least once: a retry repeats `event_id`. Return true to skip an event you have
   * already handled. Pair with `markHandled`, which runs only after your handlers succeed.
   */
  isDuplicate?: (eventId: string) => boolean | Promise<boolean>;
  markHandled?: (eventId: string) => unknown | Promise<unknown>;
  /** Called when a handler throws (the delivery then answers 500 and is retried). Default: console.error. */
  onError?: (error: unknown, event: WebhookEvent) => unknown;
}

/**
 * A ready-made webhook endpoint for any Fetch-style runtime:
 *
 * ```ts
 * // app/api/invitehook/route.ts (Next.js)
 * export const POST = webhookHandler({
 *   on: { "entry.accepted": (event) => sendWelcome(event.data.email) },
 * });
 * ```
 *
 * Answers 401 to a wrong secret, 400 to a malformed body, 500 when your handler throws (so
 * invitehook retries), and 200 otherwise.
 */
export function webhookHandler(options: WebhookHandlerOptions = {}): (request: Request) => Promise<Response> {
  // A missing secret is reported on the first delivery (a 500, so invitehook retries), not at
  // import time, which would break builds that run without runtime secrets.
  return async (request: Request): Promise<Response> => {
    let event: WebhookEvent;
    try {
      event = await verifyWebhook(request, options.secret);
    } catch (err) {
      if (err instanceof InvitehookError && err.code === "invalid_key") {
        console.error(`invitehook webhook: ${err.message}`);
        return Response.json({ error: { code: "misconfigured", message: "Webhook secret not configured." } }, { status: 500 });
      }
      if (err instanceof InvitehookError) {
        return Response.json({ error: { code: err.code, message: err.message } }, { status: err.status || 400 });
      }
      throw err;
    }
    try {
      if (options.isDuplicate && (await options.isDuplicate(event.event_id))) {
        return Response.json({ ok: true, duplicate: true });
      }
      await options.onEvent?.(event);
      const handler = options.on?.[event.event_type] as ((e: WebhookEvent) => unknown) | undefined;
      await handler?.(event);
      await options.markHandled?.(event.event_id);
      return Response.json({ ok: true });
    } catch (err) {
      if (options.onError) {
        // A failing error reporter must not turn into an unhandled rejection or skip the 500.
        try {
          await options.onError(err, event);
        } catch (reportErr) {
          console.error("invitehook webhook onError failed:", reportErr);
        }
      } else console.error(`invitehook webhook ${event.event_type} (${event.event_id}) failed:`, err);
      return Response.json({ error: { code: "handler_failed", message: "The webhook handler failed." } }, { status: 500 });
    }
  };
}
