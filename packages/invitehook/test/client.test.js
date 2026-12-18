import { test } from "node:test";
import assert from "node:assert/strict";
import { createInvitehook, InvitehookError, isInvitehookError, shareLink, refFromUrl, tokenFromUrl, VERSION, rememberRef, forgetRef, storedRef } from "../dist/index.js";
import { asBrowser, mockFetch } from "./helpers.js";
import { readFileSync } from "node:fs";

const pk = "pk_test_123";

test("VERSION matches package.json", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(VERSION, pkg.version);
});

test("join posts the email with the publishable key and returns the status", async () => {
  const fetch = mockFetch({ status: 202, body: { status: "PENDING_VERIFY" } });
  const ih = createInvitehook({ publishableKey: pk, fetch });
  assert.deepEqual(await ih.join("  ada@example.com "), { status: "PENDING_VERIFY" });
  const [call] = fetch.calls;
  assert.equal(call.url.href, "https://api.invitehook.com/v1/public/waitlist");
  assert.equal(call.method, "POST");
  assert.equal(call.headers.authorization, `Bearer ${pk}`);
  assert.equal(call.headers["content-type"], "application/json");
  assert.deepEqual(call.body, { email: "ada@example.com" });
});

test("join passes data, meta, consent and an explicit ref_code", async () => {
  const fetch = mockFetch({ status: 202, body: { status: "VERIFIED" } });
  const ih = createInvitehook({ publishableKey: pk, fetch, baseUrl: "https://api.invitehook.dev/" });
  await ih.join({ email: "a@b.co", ref_code: "launch50", data: { use: "x" }, meta: { src: "hn" }, marketing_consent: true });
  assert.equal(fetch.calls[0].url.origin, "https://api.invitehook.dev");
  assert.deepEqual(fetch.calls[0].body, { email: "a@b.co", ref_code: "launch50", data: { use: "x" }, meta: { src: "hn" }, marketing_consent: true });
});

test("join refuses an empty email without a request", async () => {
  const fetch = mockFetch({ status: 202, body: {} });
  const ih = createInvitehook({ publishableKey: pk, fetch });
  await assert.rejects(ih.join(" "), (e) => e.code === "invalid_request");
  assert.equal(fetch.calls.length, 0);
});

for (const [status, body, code] of [
  [400, { success: false, error: [{ path: ["email"], message: "Invalid email" }] }, "invalid_request"],
  [401, { error: { code: "unauthorized", message: "bad key" } }, "unauthorized"],
  [409, { error: { code: "conflict", message: "no uses left" } }, "conflict"],
  [410, { error: { code: "gone", message: "expired" } }, "gone"],
  [422, { error: { code: "disposable_email", message: "nope" } }, "disposable_email"],
  [422, { error: { code: "invalid_code", message: "nope" } }, "invalid_code"],
  [429, { error: { code: "rate_limited", message: "slow down" } }, "rate_limited"],
  [503, { error: { code: "misconfigured", message: "verify_url" } }, "misconfigured"],
  [502, "<html>bad gateway</html>", "internal"],
  [418, undefined, "unknown"],
]) {
  test(`HTTP ${status} becomes InvitehookError ${code}`, async () => {
    const fetch = mockFetch({ status, body, headers: { "x-invitehook-request-id": "req_1" } });
    const ih = createInvitehook({ publishableKey: pk, fetch });
    const err = await ih.join("a@b.co").catch((e) => e);
    assert.ok(err instanceof InvitehookError);
    assert.ok(isInvitehookError(err));
    assert.equal(err.code, code);
    assert.equal(err.status, status);
    assert.equal(err.requestId, "req_1");
    assert.equal(typeof err.userMessage, "string");
    assert.equal(fetch.calls.length, 1, "the browser client never retries");
  });
}

test("a validator 400 carries the issues in its message", async () => {
  const fetch = mockFetch({ status: 400, body: { success: false, error: [{ path: ["email"], message: "Invalid email" }] } });
  const err = await createInvitehook({ publishableKey: pk, fetch }).join("x@y.zz").catch((e) => e);
  assert.equal(err.message, "email: Invalid email");
  assert.equal(err.userMessage, "Please enter a valid email address.");
});

test("network errors and timeouts get their own codes", async () => {
  const down = createInvitehook({ publishableKey: pk, fetch: mockFetch(new TypeError("fetch failed")) });
  assert.equal((await down.join("a@b.co").catch((e) => e)).code, "network_error");

  const slow = createInvitehook({
    publishableKey: pk,
    timeoutMs: 20,
    fetch: (_u, init) => new Promise((_r, reject) => init.signal.addEventListener("abort", () => reject(new DOMException("x", "AbortError")))),
  });
  const err = await slow.join("a@b.co").catch((e) => e);
  assert.equal(err.code, "timeout");
  assert.equal(err.retryable, true);
});

test("the caller's own abort is not turned into a network error", async () => {
  const ih = createInvitehook({
    publishableKey: pk,
    fetch: (_u, init) => new Promise((_r, reject) => init.signal.addEventListener("abort", () => reject(new DOMException("x", "AbortError")))),
  });
  const ac = new AbortController();
  const p = ih.join("a@b.co", { signal: ac.signal });
  ac.abort();
  const err = await p.catch((e) => e);
  assert.equal(err.name, "AbortError");
});

test("confirm spends the token and builds the share link", async () => {
  const entry = { id: "e1", status: "VERIFIED", rank: 12, ref_code: "K7Q2MXRT" };
  const fetch = mockFetch({ status: 200, body: entry });
  const ih = createInvitehook({ publishableKey: pk, fetch, shareUrl: "https://example.com/join?ref={code}" });
  const confirmed = await ih.confirm("tok_1");
  assert.deepEqual(fetch.calls[0].body, { token: "tok_1" });
  assert.equal(fetch.calls[0].url.pathname, "/v1/public/waitlist/confirm");
  assert.equal(confirmed.rank, 12);
  assert.equal(confirmed.share_url, "https://example.com/join?ref=K7Q2MXRT");
});

test("confirm without a token outside a browser refuses clearly", async () => {
  const ih = createInvitehook({ publishableKey: pk, fetch: mockFetch({ status: 200, body: {} }) });
  await assert.rejects(ih.confirm(), (e) => e.code === "invalid_request" && /token/.test(e.message));
});

test("getEntry reads with the key, or with a verify token", async () => {
  const fetch = mockFetch({ status: 200, body: { id: "e 1", status: "VERIFIED", rank: 3, ref_code: null } });
  const ih = createInvitehook({ publishableKey: pk, fetch });
  await ih.getEntry("e 1");
  await ih.getEntry("e 1", { token: "vt_9" });
  assert.equal(fetch.calls[0].url.pathname, "/v1/public/waitlist/e%201");
  assert.equal(fetch.calls[0].headers.authorization, `Bearer ${pk}`);
  assert.equal(fetch.calls[1].headers.authorization, "Bearer vt_9");
});

test("key checks: missing (on first call), malformed, and a secret key in a browser", async () => {
  // A missing key must not throw at import/build time, only when a call needs it.
  const lazy = createInvitehook({ fetch: mockFetch({}) });
  await assert.rejects(lazy.join("a@b.co"), (e) => e.code === "invalid_key" && /Missing publishable key/.test(e.message));
  await assert.rejects(createInvitehook({ publishableKey: "", fetch: mockFetch({}) }).join("a@b.co"), (e) => e.code === "invalid_key");
  // A verify token works even without a key.
  const fetch = mockFetch({ status: 200, body: { id: "e", status: "VERIFIED", rank: 1, ref_code: null } });
  await createInvitehook({ fetch }).getEntry("e", { token: "vt" });
  assert.equal(fetch.calls[0].headers.authorization, "Bearer vt");
  assert.throws(() => createInvitehook({ publishableKey: "abc" }), (e) => e.code === "invalid_key");
  // sk_ is fine on a server (the public plane accepts it)...
  createInvitehook({ publishableKey: "sk_live", fetch: mockFetch({}) });
  // ...and refused in a browser.
  await asBrowser(() => {
    assert.throws(() => createInvitehook({ publishableKey: "sk_live" }), (e) => e.code === "invalid_key" && /never reach a browser/.test(e.message));
  });
});

test("publishable key falls back to INVITEHOOK_PUBLISHABLE_KEY on a server", async () => {
  process.env.INVITEHOOK_PUBLISHABLE_KEY = "pk_env";
  try {
    const fetch = mockFetch({ status: 202, body: { status: "VERIFIED" } });
    await createInvitehook({ fetch }).join("a@b.co");
    assert.equal(fetch.calls[0].headers.authorization, "Bearer pk_env");
  } finally {
    delete process.env.INVITEHOOK_PUBLISHABLE_KEY;
  }
});

test("in a browser, ?ref= is remembered and sent with a later join on another page", async () => {
  await asBrowser(async () => {
    const fetch = mockFetch({ status: 202, body: { status: "VERIFIED" } });
    // Landing page with ?ref=
    globalThis.location = new URL("https://example.com/?ref=ANA123");
    createInvitehook({ publishableKey: pk, fetch });
    // Later, the join page without it.
    globalThis.location = new URL("https://example.com/join");
    const ih = createInvitehook({ publishableKey: pk, fetch });
    assert.equal(ih.refCode, "ANA123");
    await ih.join("ben@example.com");
    assert.equal(fetch.calls[0].body.ref_code, "ANA123");
    // null opts out.
    await ih.join({ email: "c@example.com", ref_code: null });
    assert.equal(fetch.calls[1].body.ref_code, undefined);
    // No user-agent header in a browser: CORS only allows Authorization and Content-Type.
    assert.equal(fetch.calls[0].headers["user-agent"], undefined);
  }, "https://example.com/?ref=ANA123");
});

test("in a browser, confirm reads ?token= and shares on the page's origin", async () => {
  await asBrowser(async () => {
    const fetch = mockFetch({ status: 200, body: { id: "e", status: "VERIFIED", rank: 1, ref_code: "ZZ9" } });
    const ih = createInvitehook({ publishableKey: pk, fetch });
    const entry = await ih.confirm();
    assert.deepEqual(fetch.calls[0].body, { token: "abc" });
    assert.equal(entry.share_url, "https://example.com/?ref=ZZ9");
  }, "https://example.com/verify?token=abc");
});

test("url helpers", () => {
  assert.equal(refFromUrl("https://x.io/?ref=AB12"), "AB12");
  assert.equal(refFromUrl("https://x.io/?ref=<script>"), null);
  assert.equal(refFromUrl("https://x.io/"), null);
  assert.equal(tokenFromUrl("https://x.io/verify?token=t1"), "t1");
  assert.equal(shareLink("https://x.io/?ref={code}", "AB"), "https://x.io/?ref=AB");
  assert.equal(shareLink("https://x.io/start?utm=1", "AB"), "https://x.io/start?utm=1&ref=AB");
});

test("a stale remembered code is dropped and the join retried without it", async () => {
  await asBrowser(async (store) => {
    const fetch = mockFetch(
      { status: 422, body: { error: { code: "invalid_code", message: "expired" } } },
      { status: 202, body: { status: "VERIFIED" } },
      { status: 202, body: { status: "VERIFIED" } },
    );
    const ih = createInvitehook({ publishableKey: pk, fetch });
    assert.equal(ih.refCode, "OLD123");
    assert.deepEqual(await ih.join("ben@example.com"), { status: "VERIFIED" });
    assert.equal(fetch.calls[0].body.ref_code, "OLD123");
    assert.equal(fetch.calls[1].body.ref_code, undefined);
    assert.equal(store.size, 0, "the stored code is forgotten");
    // Still on the page with ?ref=OLD123: never attached again this session.
    assert.equal(ih.refCode, null);
    await ih.join("cy@example.com");
    assert.equal(fetch.calls[2].body.ref_code, undefined);
  }, "https://example.com/?ref=OLD123");
});

test("a used-up remembered code (409) is dropped too", async () => {
  await asBrowser(async () => {
    const fetch = mockFetch(
      { status: 409, body: { error: { code: "conflict", message: "no uses left" } } },
      { status: 202, body: { status: "VERIFIED" } },
    );
    await createInvitehook({ publishableKey: pk, fetch }).join("a@b.co");
    assert.equal(fetch.calls.length, 2);
  }, "https://example.com/?ref=FULL1");
});

test("a code passed explicitly is never dropped: the refusal reaches the caller", async () => {
  const fetch = mockFetch({ status: 422, body: { error: { code: "invalid_code", message: "nope" } } });
  const ih = createInvitehook({ publishableKey: pk, fetch });
  await assert.rejects(ih.join({ email: "a@b.co", ref_code: "TYPO" }), (e) => e.code === "invalid_code");
  assert.equal(fetch.calls.length, 1);
});

test("runJoin and runConfirm load from the root entry, without React", async () => {
  const root = await import("../dist/index.js");
  assert.equal(typeof root.runJoin, "function");
  assert.equal(typeof root.runConfirm, "function");
});

test("a Cloudflare Worker with a stub importScripts is not a browser", async () => {
  const { isBrowser } = await import("../dist/core.js");
  const saved = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  globalThis.importScripts = () => {};
  Object.defineProperty(globalThis, "navigator", { value: { userAgent: "Cloudflare-Workers" }, configurable: true });
  try {
    assert.equal(isBrowser(), false);
  } finally {
    delete globalThis.importScripts;
    if (saved) Object.defineProperty(globalThis, "navigator", saved); else delete globalThis.navigator;
  }
});

test("first touch: a later ?ref= link keeps the code already remembered", async () => {
  await asBrowser(async (store) => {
    globalThis.location = new URL("https://example.com/?ref=FIRST");
    assert.equal(rememberRef(undefined, 1000), "FIRST");
    globalThis.location = new URL("https://example.com/?ref=SECOND");
    assert.equal(rememberRef(undefined, 2000), "FIRST");
    globalThis.location = new URL("https://example.com/?ref=FIRST");
    rememberRef(undefined, 3000);
    assert.equal(JSON.parse(store.get("invitehook:ref")).at, 1000); // same code: timestamp kept
  }, "https://example.com/");
});

test("dropping a refused code keeps a different code another tab stored meanwhile", async () => {
  await asBrowser(async (store) => {
    store.set("invitehook:ref", JSON.stringify({ code: "NEWER", at: Date.now() }));
    forgetRef("OLD");
    assert.equal(storedRef(), "NEWER");
    forgetRef("newer");
    assert.equal(storedRef(), null);
  });
});
