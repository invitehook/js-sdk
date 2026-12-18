import { test } from "node:test";
import assert from "node:assert/strict";
import { Invitehook } from "../dist/server/index.js";
import { asBrowser, mockFetch, reply } from "./helpers.js";

const sk = "sk_test_123";
const entry = (id, extra = {}) => ({ id, email: `${id}@x.io`, status: "VERIFIED", rank: 1, ...extra });

test("access posts the email and adds allowed", async () => {
  const fetch = mockFetch({ body: { status: "ACCEPTED" } }, { body: { status: "VERIFIED", rank: 4 } });
  const ih = new Invitehook({ secretKey: sk, fetch });
  const a = await ih.access(" ada@x.io ", { ref_code: "VIP" });
  assert.deepEqual(a, { status: "ACCEPTED", allowed: true });
  assert.deepEqual(fetch.calls[0].body, { email: "ada@x.io", ref_code: "VIP" });
  assert.equal(fetch.calls[0].headers.authorization, `Bearer ${sk}`);
  assert.match(fetch.calls[0].headers["user-agent"], /^invitehook-js\//);
  const b = await ih.access("ben@x.io");
  assert.equal(b.allowed, false);
  assert.equal(b.rank, 4);
});

test("constructor: env key, string shorthand, pk_ refused, browser refused", async () => {
  process.env.INVITEHOOK_SECRET_KEY = "sk_env";
  try {
    const fetch = mockFetch({ body: { status: "UNLISTED" } });
    await new Invitehook({ fetch }).access("a@b.co");
    assert.equal(fetch.calls[0].headers.authorization, "Bearer sk_env");
  } finally {
    delete process.env.INVITEHOOK_SECRET_KEY;
  }
  // Missing: fine to construct (build time), refused on the first call.
  const lazy = new Invitehook({ fetch: mockFetch({ body: {} }) });
  await assert.rejects(lazy.access("a@b.co"), (e) => e.code === "invalid_key" && /INVITEHOOK_SECRET_KEY/.test(e.message));
  process.env.INVITEHOOK_SECRET_KEY = "pk_wrong";
  try {
    await assert.rejects(lazy.access("a@b.co"), (e) => /publishable key/.test(e.message));
  } finally {
    delete process.env.INVITEHOOK_SECRET_KEY;
  }
  assert.throws(() => new Invitehook("pk_live"), (e) => /publishable key/.test(e.message));
  new Invitehook("sk_ok");
  await asBrowser(() => {
    assert.throws(() => new Invitehook(sk), (e) => /must not run in a browser/.test(e.message));
    new Invitehook({ secretKey: sk, dangerouslyAllowBrowser: true });
  });
});

test("retries idempotent calls on 5xx and network errors, then succeeds", async () => {
  const fetch = mockFetch(new TypeError("reset"), { status: 502, body: "bad gateway" }, { body: { status: "UNLISTED" } });
  const ih = new Invitehook({ secretKey: sk, fetch });
  assert.equal((await ih.access("a@b.co")).status, "UNLISTED");
  assert.equal(fetch.calls.length, 3);
});

test("never retries a create, nor a 4xx, nor misconfigured", async () => {
  const f1 = mockFetch({ status: 500, body: { error: { code: "internal", message: "x" } } });
  await assert.rejects(new Invitehook({ secretKey: sk, fetch: f1 }).codes.create({ is_referral: true, is_bypass: false }));
  assert.equal(f1.calls.length, 1);
  const f2 = mockFetch({ status: 404, body: { error: { code: "not_found", message: "x" } } });
  await assert.rejects(new Invitehook({ secretKey: sk, fetch: f2 }).entries.get("e1"), (e) => e.code === "not_found");
  assert.equal(f2.calls.length, 1);
  const f3 = mockFetch({ status: 503, body: { error: { code: "misconfigured", message: "x" } } });
  await assert.rejects(new Invitehook({ secretKey: sk, fetch: f3 }).entries.get("e1"), (e) => e.code === "misconfigured");
  assert.equal(f3.calls.length, 1);
});

test("maxRetries: 0 turns retries off", async () => {
  const fetch = mockFetch({ status: 500, body: {} });
  await assert.rejects(new Invitehook({ secretKey: sk, fetch, maxRetries: 0 }).entries.get("e1"));
  assert.equal(fetch.calls.length, 1);
});

test("entries.list sends filters; all() walks every page", async () => {
  const fetch = mockFetch(
    { body: { items: [entry("a"), entry("b")], next_cursor: 2 } },
    { body: { items: [entry("c")], next_cursor: null } },
  );
  const ih = new Invitehook({ secretKey: sk, fetch });
  const ids = [];
  for await (const e of ih.entries.all({ status: "VERIFIED", limit: 2 })) ids.push(e.id);
  assert.deepEqual(ids, ["a", "b", "c"]);
  assert.equal(fetch.calls[0].url.search, "?status=VERIFIED&limit=2");
  assert.equal(fetch.calls[1].url.searchParams.get("cursor"), "2");
});

test("accept, reject and delete take an id or { email }", async () => {
  const fetch = mockFetch(
    { body: entry("e1", { status: "ACCEPTED" }) },
    { body: { items: [entry("e2")], next_cursor: null } },
    { body: entry("e2", { status: "REJECTED" }) },
    { status: 204 },
  );
  const ih = new Invitehook({ secretKey: sk, fetch });
  assert.equal((await ih.entries.accept("e1")).status, "ACCEPTED");
  assert.equal((await ih.entries.reject({ email: "e2@x.io" })).status, "REJECTED");
  assert.equal(await ih.entries.delete("e3"), undefined);
  assert.deepEqual(fetch.calls.map((c) => `${c.method} ${c.url.pathname}${c.url.search}`), [
    "POST /v1/entries/e1/accept",
    "GET /v1/entries?email=e2%40x.io&limit=1",
    "POST /v1/entries/e2/reject",
    "DELETE /v1/entries/e3",
  ]);
});

test("accept({ email }) for an unknown address is not_found, with no accept call", async () => {
  const fetch = mockFetch({ body: { items: [], next_cursor: null } });
  const ih = new Invitehook({ secretKey: sk, fetch });
  await assert.rejects(ih.entries.accept({ email: "nobody@x.io" }), (e) => e.code === "not_found");
  assert.equal(fetch.calls.length, 1);
});

test("findByEmail returns the full entry or null", async () => {
  const fetch = mockFetch(
    { body: { items: [entry("e1")], next_cursor: null } },
    { body: entry("e1", { position: 1 }) },
    { body: { items: [], next_cursor: null } },
  );
  const ih = new Invitehook({ secretKey: sk, fetch });
  assert.equal((await ih.entries.findByEmail("e1@x.io")).position, 1);
  assert.equal(await ih.entries.findByEmail("none@x.io"), null);
});

test("entries.export streams NDJSON across chunk boundaries", async () => {
  const lines = [entry("a"), entry("b"), entry("c")].map((e) => JSON.stringify(e)).join("\n") + "\n";
  const bytes = new TextEncoder().encode(lines);
  const fetch = mockFetch(() => new Response(new ReadableStream({
    start(c) {
      for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7));
      c.close();
    },
  }), { status: 200, headers: { "content-type": "application/x-ndjson" } }));
  const ih = new Invitehook({ secretKey: sk, fetch });
  const ids = [];
  for await (const e of ih.entries.export()) ids.push(e.id);
  assert.deepEqual(ids, ["a", "b", "c"]);
});

test("codes, partners, settings, email and webhooks hit the right routes", async () => {
  const fetch = mockFetch((url, init) => {
    const u = new URL(url);
    if (init.method === "GET" && u.pathname === "/v1/settings/email") return reply(404, { error: { code: "not_found", message: "none" } });
    if (init.method === "DELETE") return reply(204);
    if (u.pathname.endsWith("s") && init.method === "GET") return reply(200, { items: [], next_cursor: null });
    return reply(200, {});
  });
  const ih = new Invitehook({ secretKey: sk, fetch });
  await ih.codes.create({ is_referral: false, is_bypass: true, max_uses: 50 });
  await ih.codes.deactivate("c1");
  await ih.partners.create({ email: "p@x.io" });
  await ih.partners.report("p1");
  await ih.partners.referrals("p1", { code_id: "c1" });
  await ih.partners.delete("p1");
  await ih.settings.update({ access_mode: "open" });
  assert.equal(await ih.email.get(), null);
  await ih.email.test({ to: "me@x.io", kind: "verify" });
  await ih.email.templates("resend");
  await ih.webhooks.test();
  await ih.webhooks.deliveries({ limit: 5 });
  assert.deepEqual(fetch.calls.map((c) => `${c.method} ${c.url.pathname}${c.url.search}`), [
    "POST /v1/codes",
    "PATCH /v1/codes/c1",
    "POST /v1/partners",
    "GET /v1/partners/p1/report",
    "GET /v1/partners/p1/report/referrals?code_id=c1",
    "DELETE /v1/partners/p1",
    "PATCH /v1/settings",
    "GET /v1/settings/email",
    "POST /v1/settings/email/test",
    "GET /v1/settings/email/templates?provider=resend",
    "POST /v1/webhooks/test",
    "GET /v1/webhooks/deliveries?limit=5",
  ]);
  assert.deepEqual(fetch.calls[1].body, { active: false });
});

test("server join and confirm use the secret key on the public plane", async () => {
  const fetch = mockFetch({ status: 202, body: { status: "VERIFIED" } }, { body: { id: "e", status: "VERIFIED", rank: 1, ref_code: "X" } });
  const ih = new Invitehook({ secretKey: sk, fetch });
  await ih.join({ email: " a@b.co ", data: { from: "import" } });
  await ih.confirm("tok");
  assert.deepEqual(fetch.calls[0].body, { email: "a@b.co", data: { from: "import" } });
  assert.equal(fetch.calls[1].url.pathname, "/v1/public/waitlist/confirm");
});

test("accept/reject/delete/findByEmail refuse an empty address before any request", async () => {
  const fetch = mockFetch({ body: { items: [entry("victim")], next_cursor: null } });
  const ih = new Invitehook({ secretKey: sk, fetch });
  for (const call of [
    () => ih.entries.accept({ email: "" }),
    () => ih.entries.reject({ email: "  " }),
    () => ih.entries.delete({ email: undefined }),
    () => ih.entries.findByEmail(""),
    () => ih.entries.accept(""),
  ]) {
    await assert.rejects(call(), (e) => e.code === "invalid_request");
  }
  assert.equal(fetch.calls.length, 0);
});

test("an email lookup never acts on an entry with a different address", async () => {
  // As if the API had ignored the filter and answered with the first entry of the list.
  const fetch = mockFetch({ body: { items: [entry("someone-else")], next_cursor: null } });
  const ih = new Invitehook({ secretKey: sk, fetch });
  await assert.rejects(ih.entries.delete({ email: "ada@x.io" }), (e) => e.code === "not_found");
  assert.equal(await ih.entries.findByEmail("ada@x.io"), null);
  assert.ok(fetch.calls.every((c) => c.method === "GET"));
  // The match is case- and space-insensitive, as the API normalizes.
  const ok = mockFetch({ body: { items: [entry("ada")], next_cursor: null } }, { body: entry("ada", { status: "ACCEPTED" }) });
  await new Invitehook({ secretKey: sk, fetch: ok }).entries.accept({ email: "  ADA@x.io " });
  assert.equal(ok.calls[0].url.searchParams.get("email"), "ada@x.io");
  assert.equal(ok.calls[1].url.pathname, "/v1/entries/ada/accept");
});

test("entries.export stops mid-stream when the signal aborts", async () => {
  let pulls = 0;
  const fetch = mockFetch(() => new Response(new ReadableStream({
    pull(c) {
      pulls++;
      c.enqueue(new TextEncoder().encode(JSON.stringify(entry(`e${pulls}`)) + "\n"));
    },
  }), { status: 200 }));
  const ih = new Invitehook({ secretKey: sk, fetch });
  const ac = new AbortController();
  const seen = [];
  await assert.rejects(async () => {
    for await (const e of ih.entries.export({ signal: ac.signal })) {
      seen.push(e.id);
      if (seen.length === 3) ac.abort();
    }
  }, (e) => e.name === "AbortError");
  assert.equal(seen.length, 3);
});

test("guard: allowed, redirects per status, and caching of ACCEPTED only", async () => {
  const fetch = mockFetch(
    { body: { status: "ACCEPTED" } },
    { body: { status: "UNLISTED" } },
    { body: { status: "VERIFIED", rank: 3 } },
    { body: { status: "REJECTED" } },
    { body: { status: "PENDING_VERIFY" } },
  );
  const ih = new Invitehook({ secretKey: sk, fetch });
  const urls = { waitlistUrl: "/waitlist", waitingUrl: "/waiting" };
  assert.deepEqual(await ih.guard("Ada@x.io", urls), { status: "ACCEPTED", allowed: true, redirectTo: null });
  // Cached: no second request, whatever the case or spaces.
  assert.equal((await ih.guard(" ada@x.io ", urls)).allowed, true);
  assert.equal(fetch.calls.length, 1);
  assert.equal((await ih.guard("new@x.io", urls)).redirectTo, "/waitlist");
  const waiting = await ih.guard("w@x.io", urls);
  assert.equal(waiting.redirectTo, "/waiting");
  assert.equal(waiting.rank, 3);
  assert.equal((await ih.guard("r@x.io", { waitlistUrl: "/waitlist" })).redirectTo, "/waitlist");
  assert.equal((await ih.guard("p@x.io", {})).redirectTo, null);
  assert.equal(fetch.calls.length, 5);
});

test("guard with cacheTtlMs: 0 asks every time", async () => {
  const fetch = mockFetch({ body: { status: "ACCEPTED" } });
  const ih = new Invitehook({ secretKey: sk, fetch });
  await ih.guard("a@x.io", { cacheTtlMs: 0 });
  await ih.guard("a@x.io", { cacheTtlMs: 0 });
  assert.equal(fetch.calls.length, 2);
});

test("guard forgets a cached ACCEPTED after a delete, and on forgetAccess", async () => {
  const fetch = mockFetch(
    { body: { status: "ACCEPTED" } },
    { status: 204 },
    { body: { status: "UNLISTED" } },
    { body: { status: "ACCEPTED" } },
    { body: { status: "UNLISTED" } },
  );
  const ih = new Invitehook({ secretKey: sk, fetch });
  assert.equal((await ih.guard("a@x.io")).allowed, true);
  await ih.entries.delete("e1");
  assert.equal((await ih.guard("a@x.io")).allowed, false);
  assert.equal((await ih.guard("b@x.io")).allowed, true);
  ih.forgetAccess(" B@x.io ");
  assert.equal((await ih.guard("b@x.io")).allowed, false);
  assert.equal(fetch.calls.length, 5);
});

test("guard forgets a cached ACCEPTED after a reject", async () => {
  const fetch = mockFetch(
    { body: { status: "ACCEPTED" } },
    { body: { id: "e1", email: "a@x.io", status: "REJECTED" } },
    { body: { status: "REJECTED" } },
  );
  const ih = new Invitehook({ secretKey: sk, fetch });
  assert.equal((await ih.guard("a@x.io")).allowed, true);
  await ih.entries.reject("e1");
  const gate = await ih.guard("a@x.io", { waitlistUrl: "/w" });
  assert.equal(gate.allowed, false);
  assert.equal(gate.redirectTo, "/w");
});

test("guard sends UNLISTED to waitingUrl when it is the only url", async () => {
  const ih = new Invitehook({ secretKey: sk, fetch: mockFetch({ body: { status: "UNLISTED" } }) });
  assert.equal((await ih.guard("a@x.io", { waitingUrl: "/wait" })).redirectTo, "/wait");
});

test("a bare 503 (a proxy, maintenance) is retried; only the API's misconfigured is not", async () => {
  const fetch = mockFetch(
    { status: 503, body: "<html>Service Unavailable</html>", headers: { "content-type": "text/html" } },
    { body: { status: "UNLISTED" } },
  );
  const ih = new Invitehook({ secretKey: sk, fetch });
  assert.equal((await ih.access("a@b.co")).status, "UNLISTED");
  assert.equal(fetch.calls.length, 2);
  const f2 = mockFetch({ status: 503, body: "" });
  await assert.rejects(
    new Invitehook({ secretKey: sk, fetch: f2, maxRetries: 0 }).entries.get("e1"),
    (e) => e.code === "internal" && e.retryable,
  );
});

test("the timeout covers a body that stalls after the headers, and the call is retried", async () => {
  const stalled = () => new Response(new ReadableStream({ pull: () => new Promise(() => {}) }), { status: 200 });
  const fetch = mockFetch(stalled, { body: { status: "ACCEPTED" } });
  const ih = new Invitehook({ secretKey: sk, fetch, timeoutMs: 30 });
  assert.equal((await ih.access("a@b.co")).status, "ACCEPTED");
  assert.equal(fetch.calls.length, 2);
  const f2 = mockFetch(stalled);
  await assert.rejects(
    new Invitehook({ secretKey: sk, fetch: f2, timeoutMs: 30, maxRetries: 0 }).access("a@b.co"),
    (e) => e.code === "timeout",
  );
});

test("a body that breaks off is a retried network_error; a body that is not JSON is not", async () => {
  const broken = () => new Response(new ReadableStream({ pull: (c) => c.error(new TypeError("terminated")) }), { status: 200 });
  const fetch = mockFetch(broken, { body: { status: "VERIFIED", rank: 2 } });
  assert.equal((await new Invitehook({ secretKey: sk, fetch }).access("a@b.co")).rank, 2);
  assert.equal(fetch.calls.length, 2);
  const f2 = mockFetch({ body: "not json" });
  await assert.rejects(new Invitehook({ secretKey: sk, fetch: f2 }).entries.get("e1"), SyntaxError);
  assert.equal(f2.calls.length, 1);
  const f3 = mockFetch(() => new Response("", { status: 200 }));
  await assert.rejects(new Invitehook({ secretKey: sk, fetch: f3 }).entries.get("e1"), SyntaxError);
});

test("a missing key fails without leaving a timer behind", async () => {
  const started = Date.now();
  const ih = new Invitehook({ fetch: mockFetch({ body: {} }), timeoutMs: 60_000 });
  await assert.rejects(ih.access("a@b.co"), (e) => e.code === "invalid_key");
  // node --test would wait for a leaked 60 s timer before exiting; the test runner reports it.
  assert.ok(Date.now() - started < 1000);
});

test("guard forgets a cached ACCEPTED even when the reject call fails", async () => {
  const fetch = mockFetch(
    { body: { status: "ACCEPTED" } },
    { status: 400, body: { error: { code: "invalid_status", message: "x" } } },
    { body: { status: "REJECTED" } },
  );
  const ih = new Invitehook({ secretKey: sk, fetch });
  assert.equal((await ih.guard("a@x.io")).allowed, true);
  await assert.rejects(ih.entries.reject("e1"));
  assert.equal((await ih.guard("a@x.io")).allowed, false);
  assert.equal(fetch.calls.length, 3);
});

test("a guard in flight during a reject does not cache its answer", async () => {
  let release;
  const fetch = mockFetch(
    () => new Promise((r) => (release = () => r(reply(200, { status: "ACCEPTED" })))),
    { body: { id: "e1", email: "a@x.io", status: "REJECTED" } },
    { body: { status: "REJECTED" } },
  );
  const ih = new Invitehook({ secretKey: sk, fetch });
  const inFlight = ih.guard("a@x.io");
  await new Promise((r) => setImmediate(r));
  await ih.entries.reject("e1");
  release();
  assert.equal((await inFlight).allowed, true); // its own answer, from before the reject
  assert.equal((await ih.guard("a@x.io")).allowed, false); // asked again, not served from cache
  assert.equal(fetch.calls.length, 3);
});

test("leaving an export loop early cancels the response stream", async () => {
  let cancelled = false;
  let pulls = 0;
  const fetch = mockFetch(() => new Response(new ReadableStream({
    pull(c) {
      pulls++;
      c.enqueue(new TextEncoder().encode(JSON.stringify(entry(`e${pulls}`)) + "\n"));
    },
    cancel() {
      cancelled = true;
    },
  }), { status: 200 }));
  const ih = new Invitehook({ secretKey: sk, fetch });
  for await (const e of ih.entries.export()) {
    if (e.id === "e2") break;
  }
  assert.equal(cancelled, true);
});

test("entries.export: aborting interrupts a read that waits on a stalled stream", async () => {
  let cancelled = false;
  let sent = false;
  const fetch = mockFetch(() => new Response(new ReadableStream({
    pull(c) {
      if (sent) return new Promise(() => {}); // stalls after the first line
      sent = true;
      c.enqueue(new TextEncoder().encode(JSON.stringify(entry("e1")) + "\n"));
    },
    cancel() {
      cancelled = true;
    },
  }), { status: 200 }));
  const ih = new Invitehook({ secretKey: sk, fetch });
  const ac = new AbortController();
  const seen = [];
  await assert.rejects(async () => {
    for await (const e of ih.entries.export({ signal: ac.signal })) {
      seen.push(e.id);
      setTimeout(() => ac.abort(), 20); // while the next read is pending
    }
  }, (e) => e.name === "AbortError");
  assert.deepEqual(seen, ["e1"]);
  assert.equal(cancelled, true);
});

test("entries.export: an abort stops entries already buffered; a broken stream is a network_error", async () => {
  const two = JSON.stringify(entry("e1")) + "\n" + JSON.stringify(entry("e2")) + "\n";
  const one = () => new Response(two, { status: 200 });
  const ac = new AbortController();
  const seen = [];
  await assert.rejects(async () => {
    for await (const e of new Invitehook({ secretKey: sk, fetch: mockFetch(one) }).entries.export({ signal: ac.signal })) {
      seen.push(e.id);
      ac.abort();
    }
  }, (e) => e.name === "AbortError");
  assert.deepEqual(seen, ["e1"]);

  let pulls = 0;
  const broken = () => new Response(new ReadableStream({
    pull(c) {
      if (pulls++) return c.error(new TypeError("terminated"));
      c.enqueue(new TextEncoder().encode(JSON.stringify(entry("e1")) + "\n"));
    },
  }), { status: 200 });
  const got = [];
  await assert.rejects(async () => {
    for await (const e of new Invitehook({ secretKey: sk, fetch: mockFetch(broken) }).entries.export()) got.push(e.id);
  }, (e) => e.code === "network_error");
  assert.deepEqual(got, ["e1"]);
});

test("a caller's abort reason passes through as given, null included", async () => {
  const ac = new AbortController();
  ac.abort(null);
  await assert.rejects(
    new Invitehook({ secretKey: sk, fetch: mockFetch({ body: {} }) }).access("a@b.co", { signal: ac.signal }),
    (e) => e === null,
  );
});

test("entries.export: an abort wins over a malformed line later in the same chunk", async () => {
  const body = JSON.stringify(entry("e1")) + "\n{not json\n";
  const ac = new AbortController();
  await assert.rejects(async () => {
    for await (const e of new Invitehook({ secretKey: sk, fetch: mockFetch(() => new Response(body, { status: 200 })) }).entries.export({ signal: ac.signal })) {
      assert.equal(e.id, "e1");
      ac.abort(null);
    }
  }, (e) => e === null);
});
