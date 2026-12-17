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
import { rememberRef, shareLink, tokenFromUrl } from "./url.js";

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
   * remembered from an earlier page, if any. `null`: send no code.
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
  const key = options.publishableKey ?? (browser ? undefined : readEnv("INVITEHOOK_PUBLISHABLE_KEY"));
  if (!key) {
    throw new InvitehookError(
      "invalid_key",
      "Missing publishable key. Pass createInvitehook({ publishableKey: \"pk_…\" }); copy it from the console's Settings → API keys.",
    );
  }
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

  const cfg: TransportConfig = {
    key,
    baseUrl: normalizeBaseUrl(options.baseUrl),
    fetch: resolveFetch(options.fetch),
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    // The public plane is rate limited per IP: a retry from the browser only burns the budget.
    maxRetries: 0,
    headers: userAgentHeaders(),
  };
  const remember = options.rememberRef ?? true;
  let rememberedRef: string | null = browser && remember ? rememberRef() : null;

  const currentRef = (): string | null => {
    if (browser && remember) rememberedRef = rememberRef();
    return rememberedRef;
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
      const ref = body.ref_code === undefined ? currentRef() : body.ref_code;
      const payload: JoinRequest = { ...body, ref_code: ref?.trim() || undefined };
      return requestJson<JoinResult>(cfg, {
        method: "POST",
        path: "/v1/public/waitlist",
        body: payload,
        options: requestOptions,
      });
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
      return requestJson<PublicEntry>(token ? { ...cfg, key: token } : cfg, {
        method: "GET",
        path: `/v1/public/waitlist/${encodeURIComponent(id)}`,
        idempotent: true,
        options: rest,
      });
    },
  };
}
