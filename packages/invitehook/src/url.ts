/**
 * Small helpers for the pages around a waitlist: reading `?ref=` and `?token=`, remembering a
 * referral code between the landing page and the join form, and building share links.
 */

const REF_STORAGE_KEY = "invitehook:ref";
/** A referral code is kept this long after the visit that brought it. */
const REF_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Codes are letters and digits; anything else in `?ref=` is noise, not a code. */
const CODE_SHAPE = /^[A-Za-z0-9]{1,32}$/;

function currentUrl(url?: string | URL): URL | undefined {
  if (url !== undefined) return new URL(String(url));
  const loc = (globalThis as { location?: { href?: string } }).location;
  return loc?.href ? new URL(loc.href) : undefined;
}

/** `?ref=` from the given URL, or the current page's in a browser. Null when absent or malformed. */
export function refFromUrl(url?: string | URL, param = "ref"): string | null {
  const value = currentUrl(url)?.searchParams.get(param)?.trim();
  return value && CODE_SHAPE.test(value) ? value : null;
}

/** `?token=` from the confirmation link your verify page was opened with. */
export function tokenFromUrl(url?: string | URL, param = "token"): string | null {
  const value = currentUrl(url)?.searchParams.get(param)?.trim();
  return value ? value : null;
}

/**
 * The link a confirmed person shares. `base` is either a template containing `{code}`
 * (`https://example.com/?ref={code}`, like the `share_url` setting) or a plain URL that gets
 * `?ref=<code>` added.
 */
export function shareLink(base: string | URL, refCode: string, param = "ref"): string {
  const text = String(base);
  if (text.includes("{code}")) return text.split("{code}").join(encodeURIComponent(refCode));
  const url = new URL(text);
  url.searchParams.set(param, refCode);
  return url.toString();
}

interface StoredRef {
  code: string;
  at: number;
}

function storage(): Storage | undefined {
  try {
    return (globalThis as { localStorage?: Storage }).localStorage;
  } catch {
    // Safari private mode and sandboxed iframes throw on access.
    return undefined;
  }
}

/**
 * Remembers `?ref=` from the current page so a join on another page still credits the referrer.
 * The browser client calls it for you; call it yourself on pages without the client. Returns
 * the code now remembered, if any. First touch wins: a later visit without `?ref=` keeps it.
 */
export function rememberRef(url?: string | URL, now: number = Date.now()): string | null {
  const fromUrl = refFromUrl(url);
  const store = storage();
  const stored = storedRef(now);
  // First touch: an unexpired code keeps its place (and its timestamp) when a later link brings
  // another one, or the same one again.
  if (stored) return stored;
  if (fromUrl) {
    try {
      store?.setItem(REF_STORAGE_KEY, JSON.stringify({ code: fromUrl, at: now } satisfies StoredRef));
    } catch {
      // Quota or privacy settings: the URL still carries it for this page.
    }
    return fromUrl;
  }
  return null;
}

/** The remembered referral code, if one was seen in the last 30 days. */
export function storedRef(now: number = Date.now()): string | null {
  try {
    const raw = storage()?.getItem(REF_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredRef>;
    if (typeof parsed.code !== "string" || typeof parsed.at !== "number") return null;
    if (now - parsed.at > REF_TTL_MS) {
      storage()?.removeItem(REF_STORAGE_KEY);
      return null;
    }
    return parsed.code;
  } catch {
    return null;
  }
}

/**
 * Forgets the remembered referral code. With `code`, only if that is still the one remembered:
 * another tab may have stored a newer one since.
 */
export function forgetRef(code?: string): void {
  try {
    if (code !== undefined) {
      const raw = storage()?.getItem(REF_STORAGE_KEY);
      const stored = raw ? (JSON.parse(raw) as Partial<StoredRef>).code : undefined;
      if (typeof stored !== "string" || stored.toUpperCase() !== code.toUpperCase()) return;
    }
    storage()?.removeItem(REF_STORAGE_KEY);
  } catch {
    // Nothing to forget.
  }
}
