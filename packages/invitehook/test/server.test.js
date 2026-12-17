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
  assert.throws(() => new Invitehook(), (e) => e.code === "invalid_key" && /INVITEHOOK_SECRET_KEY/.test(e.message));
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
