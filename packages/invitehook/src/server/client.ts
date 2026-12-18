import {
  type ClientOptions,
  DEFAULT_TIMEOUT_MS,
  type HttpRequest,
  isBrowser,
  normalizeBaseUrl,
  type Query,
  readEnv,
  requestJson,
  type RequestOptions,
  resolveFetch,
  send,
  type TransportConfig,
  userAgentHeaders,
} from "../core.js";
import { InvitehookError } from "../errors.js";
import type {
  AccessRequest,
  AccessResponse,
  Code,
  CodeCreate,
  CodePage,
  CodePatch,
  EmailProvider,
  EmailProviderName,
  EmailProviderPut,
  EmailTemplates,
  EmailTestRequest,
  Entry,
  EntryPage,
  EntrySummary,
  JoinRequest,
  JoinResult,
  ListCodesParams,
  ListDeliveriesParams,
  ListEntriesParams,
  ListPartnerReferralsParams,
  ListPartnersParams,
  Partner,
  PartnerCreate,
  PartnerPage,
  PartnerPatch,
  PartnerReferral,
  PartnerReferralPage,
  PartnerReport,
  PublicEntry,
  Settings,
  SettingsPatch,
  WebhookDelivery,
  WebhookDeliveryPage,
  WebhookTestSent,
} from "../types.js";

export interface ServerOptions extends ClientOptions {
  /** Your project's secret key, `sk_…`. Default: the `INVITEHOOK_SECRET_KEY` environment variable. */
  secretKey?: string;
  /**
   * Extra attempts after a network error, a timeout or a 5xx, for calls that are safe to repeat
   * (reads, accept, reject, access, updates). Default 2. Creates are never retried.
   */
  maxRetries?: number;
  /** Lets this client run in a browser. Don't: a secret key there is readable by anyone. */
  dangerouslyAllowBrowser?: boolean;
}

/** `/v1/access`'s answer, plus `allowed`: true exactly when the status is `ACCEPTED`. */
export type AccessResult = AccessResponse & { allowed: boolean };

/** What `access()` takes besides the email. */
export type AccessOptions = Omit<AccessRequest, "email"> & RequestOptions;

/** Where `guard()` sends people who may not in yet. Unset ones fall back as listed. */
export interface GuardOptions extends RequestOptions {
  /** No entry (`UNLISTED`): your waitlist page. */
  waitlistUrl?: string;
  /** On the list but not let in (`VERIFIED`, `PENDING_VERIFY`). Default: `waitlistUrl`. */
  waitingUrl?: string;
  /** `REJECTED`. Default: `waitingUrl`, then `waitlistUrl`. */
  rejectedUrl?: string;
  /** A code the person typed at login; a bypass code lets them in. */
  ref_code?: string;
  /**
   * How long an `ACCEPTED` answer is remembered in this process, in ms, so a guard that runs on
   * every request doesn't call the API every time. Default 60 000; 0 turns it off. Only
   * `ACCEPTED` is cached: someone still waiting is checked again on their next request. An
   * entry rejected or deleted through this client is forgotten at once; see `forgetAccess()` for others.
   */
  cacheTtlMs?: number;
}

/** `guard()`'s answer: `access()` plus where to send someone who may not in. */
export type GuardResult = AccessResult & {
  /** Null when allowed; otherwise the URL from the options for their status (null if unset). */
  redirectTo: string | null;
};

/** An entry named by its id, or by its email address. */
export type EntryRef = string | { email: string };

type Page<T> = { items: T[]; next_cursor: number | null };

/** Walks every page of a cursor-paged list, one item at a time. */
async function* paginate<T, P extends { cursor?: number }>(
  params: P,
  fetchPage: (params: P) => Promise<Page<T>>,
): AsyncGenerator<T, void, undefined> {
  let cursor: number | undefined = params.cursor;
  for (;;) {
    const page = await fetchPage({ ...params, cursor });
    for (const item of page.items) yield item;
    if (page.next_cursor === null || page.items.length === 0) return;
    cursor = page.next_cursor;
  }
}

const id = (value: string): string => encodeURIComponent(value);

/** The API's own normalization: matched "after the same normalization join applies". */
const normalizeEmail = (email: string): string => email.trim().toLowerCase();

/** Shared by the resource classes: one transport, one place that sends. */
class Base {
  /** @internal */
  protected readonly cfg: TransportConfig;
  constructor(cfg: TransportConfig) {
    this.cfg = cfg;
  }
  protected call<T>(req: HttpRequest): Promise<T> {
    return requestJson<T>(this.cfg, req);
  }
}

/** The waitlist itself: list, read, accept, reject, delete, export. */
export class Entries extends Base {
  /** @internal Called after a reject or delete, so a cached `guard()` answer can't outlive it. */
  onDelete: () => void = () => {};

  /** One page of entries, oldest first. Filter by `status`, `email`, `q` (contains), `code_id`, `partner_id`. */
  list(params: ListEntriesParams = {}, options?: RequestOptions): Promise<EntryPage> {
    return this.call({ method: "GET", path: "/v1/entries", query: params as Query, idempotent: true, options });
  }

  /**
   * Every entry matching the filters, across pages:
   * `for await (const entry of invitehook.entries.all({ status: "VERIFIED" })) …`
   */
  all(params: Omit<ListEntriesParams, "cursor"> = {}, options?: RequestOptions): AsyncGenerator<EntrySummary, void, undefined> {
    return paginate(params as ListEntriesParams, (p) => this.list(p, options));
  }

  /** Everything held about one entry. */
  get(entryId: string, options?: RequestOptions): Promise<Entry> {
    return this.call({ method: "GET", path: `/v1/entries/${id(entryId)}`, idempotent: true, options });
  }

  /** The entry for this address (matched as join normalizes it), or null when there is none. */
  async findByEmail(email: string, options?: RequestOptions): Promise<Entry | null> {
    const summary = await this.lookup(email, options);
    return summary ? this.get(summary.id, options) : null;
  }

  /**
   * Lets someone in: sends the accepted email (if you set one up) and posts `entry.accepted`.
   * Accepting an accepted entry changes nothing. Takes an id or `{ email }`.
   */
  async accept(entry: EntryRef, options?: RequestOptions): Promise<Entry> {
    const entryId = await this.resolve(entry, options);
    return this.call({ method: "POST", path: `/v1/entries/${id(entryId)}/accept`, idempotent: true, options });
  }

  /** Rejects someone: posts `entry.rejected`, sends no email. Takes an id or `{ email }`. */
  async reject(entry: EntryRef, options?: RequestOptions): Promise<Entry> {
    const entryId = await this.resolve(entry, options);
    // Forget cached access even if the call fails: the server may have applied it anyway.
    try {
      return await this.call<Entry>({ method: "POST", path: `/v1/entries/${id(entryId)}/reject`, idempotent: true, options });
    } finally {
      this.onDelete();
    }
  }

  /** Erases an entry and everything held about it (a GDPR erasure). Takes an id or `{ email }`. */
  async delete(entry: EntryRef, options?: RequestOptions): Promise<void> {
    const entryId = await this.resolve(entry, options);
    try {
      await this.call<void>({ method: "DELETE", path: `/v1/entries/${id(entryId)}`, idempotent: true, options });
    } finally {
      this.onDelete();
    }
  }

  /**
   * Streams every entry in full, in join order, without holding the list in memory:
   * `for await (const entry of invitehook.entries.export()) …`
   */
  async *export(options?: RequestOptions): AsyncGenerator<Entry, void, undefined> {
    const res = await send(this.cfg, { method: "GET", path: "/v1/entries/export", idempotent: true, options });
    if (!res.body) {
      yield* parseLines<Entry>(await res.text());
      return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffered = "";
    let finished = false;
    // The caller's signal also interrupts a read that is waiting on a stalled stream. (The
    // per-attempt timeout stops at the headers: a large export may take longer.)
    const signal = options?.signal;
    // The signal's own reason, as fetch rejects with it (even null); a stand-in only for
    // runtimes whose signals carry none.
    const abortReason = (): unknown =>
      signal && signal.reason !== undefined ? signal.reason : new DOMException("Aborted", "AbortError");
    // Entries already buffered stop at an abort too, not only the next read.
    // Checked before each record is parsed, so an abort wins over a bad line that follows.
    const entries = (text: string): Generator<Entry> =>
      parseLines<Entry>(text, () => {
        if (signal?.aborted) throw abortReason();
      });
    let onAbort: (() => void) | undefined;
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(abortReason());
      signal?.addEventListener("abort", onAbort, { once: true });
    });
    aborted.catch(() => {});
    try {
      for (;;) {
        if (signal?.aborted) throw abortReason();
        let chunk: ReadableStreamReadResult<Uint8Array>;
        try {
          chunk = signal ? await Promise.race([reader.read(), aborted]) : await reader.read();
        } catch (err) {
          if (signal?.aborted) throw err;
          // The connection broke mid-stream. Not retried: entries were already handed out.
          throw new InvitehookError("network_error", `The export stream broke off: ${String(err)}`, { cause: err });
        }
        const { done, value } = chunk;
        if (done) break;
        buffered += decoder.decode(value, { stream: true });
        const lines = buffered.split("\n");
        buffered = lines.pop() ?? "";
        yield* entries(lines.join("\n"));
      }
      buffered += decoder.decode();
      yield* entries(buffered);
      finished = true;
    } finally {
      if (onAbort) signal?.removeEventListener("abort", onAbort);
      // A loop that breaks or throws, or an abort, leaves the body unread: cancel it to free the
      // connection.
      if (!finished) await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }

  private async resolve(entry: EntryRef, options?: RequestOptions): Promise<string> {
    if (typeof entry === "string") {
      if (entry.trim() === "") throw new InvitehookError("invalid_request", "An entry id is required.");
      return entry;
    }
    const found = await this.lookup(entry?.email, options);
    if (!found) throw new InvitehookError("not_found", `No entry for ${entry.email}.`, { status: 404 });
    return found.id;
  }

  /**
   * The entry with exactly this address, or null. Refuses an empty address before any request,
   * and checks the match itself, so a filter the API ignored can never pick someone else's entry
   * for an accept, reject or delete.
   */
  private async lookup(email: unknown, options?: RequestOptions): Promise<EntrySummary | null> {
    const wanted = typeof email === "string" ? normalizeEmail(email) : "";
    if (!wanted) throw new InvitehookError("invalid_request", "An email address is required.");
    const page = await this.list({ email: wanted, limit: 1 }, options);
    const first = page.items[0];
    return first && normalizeEmail(first.email) === wanted ? first : null;
  }
}

/** One record per non-empty line. `beforeEach` runs before each parse: export's abort check. */
function* parseLines<T>(text: string, beforeEach?: () => void): Generator<T, void, undefined> {
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    beforeEach?.();
    yield JSON.parse(trimmed) as T;
  }
}

/** Referral and bypass codes: for a launch, a community, a partner. */
export class Codes extends Base {
  /** One page of codes. `personal: "true"` lists people's own referral codes instead of yours. */
  list(params: ListCodesParams = {}, options?: RequestOptions): Promise<CodePage> {
    return this.call({ method: "GET", path: "/v1/codes", query: params as Query, idempotent: true, options });
  }
  /** Every code matching the filters, across pages. */
  all(params: Omit<ListCodesParams, "cursor"> = {}, options?: RequestOptions): AsyncGenerator<Code, void, undefined> {
    return paginate(params as ListCodesParams, (p) => this.list(p, options));
  }
  /** Creates a code. Omit `code` for a generated one (8 characters, hard to guess). */
  create(input: CodeCreate, options?: RequestOptions): Promise<Code> {
    return this.call({ method: "POST", path: "/v1/codes", body: input, options });
  }
  get(codeId: string, options?: RequestOptions): Promise<Code> {
    return this.call({ method: "GET", path: `/v1/codes/${id(codeId)}`, idempotent: true, options });
  }
  /** Changes `active`, `max_uses`, `expires_at`, `meta`, `note` or `partner_id`; null clears. */
  update(codeId: string, patch: CodePatch, options?: RequestOptions): Promise<Code> {
    return this.call({ method: "PATCH", path: `/v1/codes/${id(codeId)}`, body: patch, idempotent: true, options });
  }
  /** Turns a code off; people who already used it keep their place. */
  deactivate(codeId: string, options?: RequestOptions): Promise<Code> {
    return this.update(codeId, { active: false }, options);
  }
}

/** Partners: creators, newsletters and communities promoting their own codes. */
export class Partners extends Base {
  list(params: ListPartnersParams = {}, options?: RequestOptions): Promise<PartnerPage> {
    return this.call({ method: "GET", path: "/v1/partners", query: params as Query, idempotent: true, options });
  }
  all(params: Omit<ListPartnersParams, "cursor"> = {}, options?: RequestOptions): AsyncGenerator<Partner, void, undefined> {
    return paginate(params as ListPartnersParams, (p) => this.list(p, options));
  }
  create(input: PartnerCreate, options?: RequestOptions): Promise<Partner> {
    return this.call({ method: "POST", path: "/v1/partners", body: input, options });
  }
  get(partnerId: string, options?: RequestOptions): Promise<Partner> {
    return this.call({ method: "GET", path: `/v1/partners/${id(partnerId)}`, idempotent: true, options });
  }
  update(partnerId: string, patch: PartnerPatch, options?: RequestOptions): Promise<Partner> {
    return this.call({ method: "PATCH", path: `/v1/partners/${id(partnerId)}`, body: patch, idempotent: true, options });
  }
  /** Deletes the partner; their codes are unlinked and keep working. */
  async delete(partnerId: string, options?: RequestOptions): Promise<void> {
    await this.call<void>({ method: "DELETE", path: `/v1/partners/${id(partnerId)}`, idempotent: true, options });
  }
  /** The partner's own results, safe to show them: counts per code, nothing identifying. */
  report(partnerId: string, options?: RequestOptions): Promise<PartnerReport> {
    return this.call({ method: "GET", path: `/v1/partners/${id(partnerId)}/report`, idempotent: true, options });
  }
  /** One page of the partner's referrals, with masked addresses. */
  referrals(partnerId: string, params: ListPartnerReferralsParams = {}, options?: RequestOptions): Promise<PartnerReferralPage> {
    return this.call({
      method: "GET",
      path: `/v1/partners/${id(partnerId)}/report/referrals`,
      query: params as Query,
      idempotent: true,
      options,
    });
  }
  /** Every referral of the partner, across pages. */
  allReferrals(partnerId: string, params: Omit<ListPartnerReferralsParams, "cursor"> = {}, options?: RequestOptions): AsyncGenerator<PartnerReferral, void, undefined> {
    return paginate(params as ListPartnerReferralsParams, (p) => this.referrals(partnerId, p, options));
  }
}

/** The project's settings: verify, login and share URLs, verification, access mode, webhook. */
export class SettingsResource extends Base {
  get(options?: RequestOptions): Promise<Settings> {
    return this.call({ method: "GET", path: "/v1/settings", idempotent: true, options });
  }
  /** Changes only the fields given. `access_mode: "open"` is permanent. */
  update(patch: SettingsPatch, options?: RequestOptions): Promise<Settings> {
    return this.call({ method: "PATCH", path: "/v1/settings", body: patch, idempotent: true, options });
  }
}

/** The project's email provider (Plunk or Resend) and its templates. */
export class Email extends Base {
  /** The configured provider, or null when there is none (invitehook then sends no email). */
  async get(options?: RequestOptions): Promise<EmailProvider | null> {
    try {
      return await this.call<EmailProvider>({ method: "GET", path: "/v1/settings/email", idempotent: true, options });
    } catch (err) {
      if (err instanceof InvitehookError && err.code === "not_found") return null;
      throw err;
    }
  }
  /** Connects or changes the provider. `api_key` is write-only. */
  set(input: EmailProviderPut, options?: RequestOptions): Promise<EmailProvider> {
    return this.call({ method: "PUT", path: "/v1/settings/email", body: input, idempotent: true, options });
  }
  /** Disconnects the provider; invitehook stops sending email for the project. */
  async remove(options?: RequestOptions): Promise<void> {
    await this.call<void>({ method: "DELETE", path: "/v1/settings/email", idempotent: true, options });
  }
  /** The starter templates, for the given provider or the configured one. */
  templates(provider?: EmailProviderName, options?: RequestOptions): Promise<EmailTemplates> {
    return this.call({ method: "GET", path: "/v1/settings/email/templates", query: { provider }, idempotent: true, options });
  }
  /** Sends a test email of one kind; the result shows up in `get()`'s health. */
  test(input: EmailTestRequest, options?: RequestOptions): Promise<EmailProvider> {
    return this.call({ method: "POST", path: "/v1/settings/email/test", body: input, options });
  }
  /** Creates the starter templates in your provider and links them. */
  installTemplates(options?: RequestOptions): Promise<EmailProvider> {
    return this.call({ method: "POST", path: "/v1/settings/email/install-templates", options });
  }
}

/** Webhook deliveries and test sends. Checking a delivery is `verifyWebhook()`. */
export class Webhooks extends Base {
  /** One page of the delivery log, newest first. */
  deliveries(params: ListDeliveriesParams = {}, options?: RequestOptions): Promise<WebhookDeliveryPage> {
    return this.call({ method: "GET", path: "/v1/webhooks/deliveries", query: params as Query, idempotent: true, options });
  }
  /** Every delivery in the log, across pages. */
  allDeliveries(params: Omit<ListDeliveriesParams, "cursor"> = {}, options?: RequestOptions): AsyncGenerator<WebhookDelivery, void, undefined> {
    return paginate(params as ListDeliveriesParams, (p) => this.deliveries(p, options));
  }
  /** Sends a `webhook.test` event to your webhook URL. */
  test(options?: RequestOptions): Promise<WebhookTestSent> {
    return this.call({ method: "POST", path: "/v1/webhooks/test", options });
  }
}

function checkSecretKey(key: string): void {
  if (key.startsWith("pk_")) {
    throw new InvitehookError(
      "invalid_key",
      "That's the publishable key (pk_…). The server client needs the secret key (sk_…); the publishable key belongs in createInvitehook() on your site.",
    );
  }
  if (!key.startsWith("sk_")) {
    throw new InvitehookError("invalid_key", "That doesn't look like an invitehook secret key: it should start with sk_.");
  }
}

/**
 * The server client. Holds your secret key: use it only in server code.
 *
 * ```ts
 * import { Invitehook } from "invitehook/server";
 *
 * const invitehook = new Invitehook(); // reads INVITEHOOK_SECRET_KEY
 * const { allowed } = await invitehook.access("ada@example.com");
 * ```
 */
export class Invitehook {
  readonly entries: Entries;
  readonly codes: Codes;
  readonly partners: Partners;
  readonly settings: SettingsResource;
  readonly email: Email;
  readonly webhooks: Webhooks;
  readonly #cfg: TransportConfig;
  /** guard()'s memory of ACCEPTED answers: normalized email -> expiry time. */
  readonly #accepted: Map<string, number> = new Map();
  /** Bumped on every invalidation, so a guard() call in flight knows not to cache its answer. */
  #generation = 0;

  #invalidate(email?: string): void {
    this.#generation++;
    if (email === undefined) this.#accepted.clear();
    else this.#accepted.delete(email.trim().toLowerCase());
  }

  constructor(options: ServerOptions | string = {}) {
    const opts: ServerOptions = typeof options === "string" ? { secretKey: options } : options;
    if (isBrowser() && !opts.dangerouslyAllowBrowser) {
      throw new InvitehookError(
        "invalid_key",
        "invitehook/server holds your secret key and must not run in a browser. Use createInvitehook from \"invitehook\" with your publishable key there.",
      );
    }
    // A wrong key is a bug: refuse it now. A missing one may only mean the env isn't loaded yet
    // (next build, a Docker build without secrets): refuse it on the first call instead.
    if (opts.secretKey) checkSecretKey(opts.secretKey);
    let key: string | undefined = opts.secretKey || undefined;
    const resolveKey = (): string => {
      if (key) return key;
      const fromEnv = readEnv("INVITEHOOK_SECRET_KEY");
      if (!fromEnv) {
        throw new InvitehookError(
          "invalid_key",
          "Missing secret key. Set INVITEHOOK_SECRET_KEY, or pass new Invitehook({ secretKey: \"sk_…\" }) (on Cloudflare Workers, from env).",
        );
      }
      checkSecretKey(fromEnv);
      return (key = fromEnv);
    };
    this.#cfg = {
      get key(): string {
        return resolveKey();
      },
      baseUrl: normalizeBaseUrl(opts.baseUrl),
      fetch: resolveFetch(opts.fetch),
      timeoutMs: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      maxRetries: opts.maxRetries ?? 2,
      headers: userAgentHeaders(),
    };
    this.entries = new Entries(this.#cfg);
    this.entries.onDelete = () => this.#invalidate();
    this.codes = new Codes(this.#cfg);
    this.partners = new Partners(this.#cfg);
    this.settings = new SettingsResource(this.#cfg);
    this.email = new Email(this.#cfg);
    this.webhooks = new Webhooks(this.#cfg);
  }

  /**
   * May this person in? Call it at login. Branch on `status` (`ACCEPTED`, `VERIFIED` with
   * `rank`, `PENDING_VERIFY`, `REJECTED`, `UNLISTED`) or just on `allowed`. Never sends email,
   * never rate limited. A bypass code in `ref_code` lets them in on the spot.
   */
  async access(email: string, options: AccessOptions = {}): Promise<AccessResult> {
    const { signal, timeoutMs, ...rest } = options;
    const result = await requestJson<AccessResponse>(this.#cfg, {
      method: "POST",
      path: "/v1/access",
      body: { email: email.trim(), ...rest } satisfies AccessRequest,
      idempotent: true,
      options: { signal, timeoutMs },
    });
    return { ...result, allowed: result.status === "ACCEPTED" };
  }

  /**
   * The login gate for middleware: may this signed-in person use your app, and if not, where do
   * they go? Run it on the server, after your auth provider has told you who they are. A gate
   * in the browser can be skipped by anyone.
   *
   * ```ts
   * const gate = await invitehook.guard(user.email, { waitlistUrl: "/waitlist" });
   * if (!gate.allowed) return Response.redirect(new URL(gate.redirectTo ?? "/waitlist", request.url));
   * ```
   */
  async guard(email: string, options: GuardOptions = {}): Promise<GuardResult> {
    const { waitlistUrl, waitingUrl, rejectedUrl, cacheTtlMs = 60_000, ref_code, signal, timeoutMs } = options;
    const key = email.trim().toLowerCase();
    const now = Date.now();
    const generation = this.#generation;
    const cached = cacheTtlMs > 0 && !ref_code ? this.#accepted.get(key) : undefined;
    let result: AccessResult;
    if (cached !== undefined && cached > now) {
      result = { status: "ACCEPTED", allowed: true };
    } else {
      result = await this.access(email, { ref_code, signal, timeoutMs });
      // A reject, delete or forgetAccess() while this call was out: its answer may predate it.
      if (generation !== this.#generation) {
        // Don't cache it.
      } else if (result.allowed && cacheTtlMs > 0) {
        if (this.#accepted.size >= 10_000) this.#accepted.clear();
        this.#accepted.set(key, now + cacheTtlMs);
      } else {
        this.#accepted.delete(key);
      }
    }
    const waiting = waitingUrl ?? waitlistUrl;
    const redirectTo = result.allowed
      ? null
      : result.status === "UNLISTED"
        ? waitlistUrl ?? waitingUrl ?? null
        : result.status === "REJECTED"
          ? rejectedUrl ?? waiting ?? null
          : waiting ?? null;
    return { ...result, redirectTo };
  }

  /**
   * Drops `guard()`'s cached `ACCEPTED` answer for one address, or for everyone. Deleting an entry
   * through this client does it for you; call it when an entry is deleted elsewhere (the console,
   * another server), e.g. from your webhook handler.
   */
  forgetAccess(email?: string): void {
    this.#invalidate(email);
  }

  /** Puts someone on the list from your server (a server action, an import, a signup hook). */
  join(input: JoinRequest | string, options?: RequestOptions): Promise<JoinResult> {
    const body: JoinRequest = typeof input === "string" ? { email: input } : input;
    return requestJson<JoinResult>(this.#cfg, {
      method: "POST",
      path: "/v1/public/waitlist",
      body: { ...body, email: body.email.trim() },
      options,
    });
  }

  /** Spends a confirmation token from your server, e.g. in a route that renders the verify page. */
  confirm(token: string, options?: RequestOptions): Promise<PublicEntry> {
    return requestJson<PublicEntry>(this.#cfg, {
      method: "POST",
      path: "/v1/public/waitlist/confirm",
      body: { token },
      idempotent: true,
      options,
    });
  }
}
