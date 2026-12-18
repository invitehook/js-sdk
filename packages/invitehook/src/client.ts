import {
  type ClientOptions,
  DEFAULT_TIMEOUT_MS,
  isBrowser,
  normalizeBaseUrl,
  readEnv,
  requestJson,
  type RequestOptions,
  resolveFetch,
  type TransportConfig,
  userAgentHeaders,
} from "./core.js";
import { InvitehookError } from "./errors.js";
import type { JoinRequest, JoinResult, PublicEntry } from "./types.js";
import { forgetRef, rememberRef, shareLink, tokenFromUrl } from "./url.js";

export interface InvitehookOptions extends ClientOptions {
  /**
   * Your project's publishable key, `pk_…`. Safe to ship in your site's JavaScript.
   * Outside a browser it falls back to `INVITEHOOK_PUBLISHABLE_KEY`.
   */
  publishableKey?: string;
  /**
   * Remember `?ref=` from the page the visitor lands on, so a join on another page still
   * credits whoever shared the link. Default true. Stored in localStorage for 30 days.
   */
  rememberRef?: boolean;
  /**
   * Where share links point, for `confirm()`'s `share_url`: a template with `{code}`
   * (`https://example.com/?ref={code}`) or a URL that gets `?ref=`. Default: the current
   * page's origin, in a browser.
   */
  shareUrl?: string;
}

/** What `join()` takes: the API's join body, with `ref_code` filled in for you when omitted. */
export type JoinInput = Omit<JoinRequest, "ref_code"> & {
  /**
   * The referral or bypass code. Omitted (`undefined`): the code from `?ref=` or the one
   * remembered from an earlier page, if any; if the API refuses that code (expired, inactive,
   * used up), the join is retried without it, so a stale link never blocks a sign-up.
   * `null`: send no code. A code you pass yourself is never dropped: a refusal throws.
   */
  ref_code?: string | null;
};

/** The entry after confirmation, plus the link the person can share. */
export interface ConfirmedEntry extends PublicEntry {
  /** Their share link, built from `shareUrl` (or the page's origin); null before they have a code. */
  share_url: string | null;
}

export interface GetEntryOptions extends RequestOptions {
  /** Read with the verify token from the confirmation link instead of the client's key. */
  token?: string;
}

/** The client for your site: join, confirm, read one entry. */
export interface InvitehookClient {
  /**
   * Puts someone on the waitlist. Resolves with `PENDING_VERIFY` (check your inbox),
   * `VERIFIED` (you're on the list) or `ACCEPTED` (open registration: you're in).
   * The answer is the same for a new and an already-listed address.
   */
  join(input: JoinInput | string, options?: RequestOptions): Promise<JoinResult>;
  /**
   * Spends the token from the confirmation link and returns the person's rank and referral code.
   * Without a token it reads `?token=` from the current page. Safe to call on page load: a link
   * opened twice answers the same entry. An expired link throws with code `gone`.
   */
  confirm(token?: string | null, options?: RequestOptions): Promise<ConfirmedEntry>;
  /** Reads one entry's status, rank and referral code. */
  getEntry(id: string, options?: GetEntryOptions): Promise<PublicEntry>;
  /** The referral code `join()` will send when you don't pass one. */
  readonly refCode: string | null;
}

/**
 * Creates the client for your site.
 *
 * ```ts
 * const invitehook = createInvitehook({ publishableKey: "pk_…" });
 * await invitehook.join("ada@example.com");
 * ```
 */
export function createInvitehook(options: InvitehookOptions = {}): InvitehookClient {
  const browser = isBrowser();
  const checkKey = (key: string): void => {
    if (key.startsWith("sk_")) {
      if (browser) {
        throw new InvitehookError(
          "invalid_key",
          "A secret key (sk_…) must never reach a browser: anyone could read and change your whole list. Use the publishable key (pk_…) here, and rotate the secret key in the console if it has shipped.",
        );
      }
    } else if (!key.startsWith("pk_")) {
      throw new InvitehookError("invalid_key", "That doesn't look like an invitehook key: it should start with pk_.");
    }
  };
  // A wrong key is a bug: refuse it now. A missing one may only mean the env isn't set at build
  // time (next build, prerendering): refuse it on the first call instead.
  if (options.publishableKey) checkKey(options.publishableKey);
  let key: string | undefined = options.publishableKey || undefined;
  const resolveKey = (): string => {
    if (key) return key;
    const fromEnv = browser ? undefined : readEnv("INVITEHOOK_PUBLISHABLE_KEY");
    if (!fromEnv) {
      throw new InvitehookError(
        "invalid_key",
        "Missing publishable key. Pass createInvitehook({ publishableKey: \"pk_…\" }); copy it from the console's Settings → API keys.",
      );
    }
    checkKey(fromEnv);
    return (key = fromEnv);
  };

  const cfg: TransportConfig = {
    get key(): string {
      return resolveKey();
    },
    baseUrl: normalizeBaseUrl(options.baseUrl),
    fetch: resolveFetch(options.fetch),
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    // The public plane is rate limited per IP: a retry from the browser only burns the budget.
    maxRetries: 0,
    headers: userAgentHeaders(),
  };
  const remember = options.rememberRef ?? true;
  // Codes the API refused this session: never attached automatically again.
  const refused = new Set<string>();
  let rememberedRef: string | null = browser && remember ? rememberRef() : null;

  const currentRef = (): string | null => {
    if (browser && remember) rememberedRef = rememberRef();
    return rememberedRef && !refused.has(rememberedRef.toUpperCase()) ? rememberedRef : null;
  };

  const shareBase = (): string | null => {
    if (options.shareUrl) return options.shareUrl;
    const origin = (globalThis as { location?: { origin?: string } }).location?.origin;
    return origin && origin !== "null" ? `${origin}/` : null;
  };

  return {
    get refCode(): string | null {
      return currentRef();
    },

    async join(input, requestOptions) {
      const body: JoinInput = typeof input === "string" ? { email: input } : { ...input };
      if (typeof body.email !== "string" || body.email.trim() === "") {
        throw new InvitehookError("invalid_request", "An email address is required.");
      }
      body.email = body.email.trim();
      const auto = body.ref_code === undefined;
      const ref = (auto ? currentRef() : body.ref_code)?.trim() || undefined;
      const send = (ref_code: string | undefined): Promise<JoinResult> =>
        requestJson<JoinResult>(cfg, {
          method: "POST",
          path: "/v1/public/waitlist",
          body: { ...body, ref_code } satisfies JoinRequest,
          options: requestOptions,
        });
      try {
        return await send(ref);
      } catch (err) {
        // A code we attached on our own (an old link, an expired or used-up code) must never cost
        // the visitor their place: drop it and join without it. A code you passed still throws.
        if (
          auto && ref && err instanceof InvitehookError &&
          (err.code === "invalid_code" || err.code === "conflict")
        ) {
          refused.add(ref.toUpperCase());
          forgetRef(ref);
          return send(undefined);
        }
        throw err;
      }
    },

    async confirm(token, requestOptions) {
      const value = token ?? tokenFromUrl();
      if (!value) {
        throw new InvitehookError(
          "invalid_request",
          "No confirmation token: pass it to confirm(), or open this page from the confirmation link (?token=…).",
        );
      }
      const entry = await requestJson<PublicEntry>(cfg, {
        method: "POST",
        path: "/v1/public/waitlist/confirm",
        body: { token: value },
        idempotent: true,
        options: requestOptions,
      });
      const base = shareBase();
      return {
        ...entry,
        share_url: entry.ref_code && base ? shareLink(base, entry.ref_code) : null,
      };
    },

    async getEntry(id, requestOptions = {}) {
      const { token, ...rest } = requestOptions;
      // Built field by field: spreading cfg would read its key, which may not be set.
      const auth: TransportConfig = token
        ? { key: token, baseUrl: cfg.baseUrl, fetch: cfg.fetch, timeoutMs: cfg.timeoutMs, maxRetries: 0, headers: cfg.headers }
        : cfg;
      return requestJson<PublicEntry>(auth, {
        method: "GET",
        path: `/v1/public/waitlist/${encodeURIComponent(id)}`,
        idempotent: true,
        options: rest,
      });
    },
  };
}
