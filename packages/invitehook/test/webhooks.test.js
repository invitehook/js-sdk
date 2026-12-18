import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyWebhook, webhookHandler, isAuthentic } from "../dist/server/index.js";

const secret = "whsec_0123456789abcdef";
const event = {
  event_id: "evt_1",
  occurred_at: "2026-12-17T12:00:00.000Z",
  project_id: "prj_1",
  event_type: "entry.accepted",
  data: { entry_id: "e1", email: "ada@x.io", status: "ACCEPTED", rank: null },
};
const delivery = (auth = `Bearer ${secret}`, body = JSON.stringify(event)) =>
  new Request("https://app.example.com/hooks", {
    method: "POST",
    headers: { authorization: auth, "content-type": "application/json", "x-invitehook-event-id": "evt_1" },
    body,
  });

test("verifyWebhook accepts the right secret and returns the event", async () => {
  assert.deepEqual(await verifyWebhook(delivery(), secret), event);
});

test("verifyWebhook refuses a wrong or missing secret", async () => {
  await assert.rejects(verifyWebhook(delivery("Bearer nope"), secret), (e) => e.code === "invalid_signature" && e.status === 401);
  await assert.rejects(verifyWebhook(delivery(""), secret), (e) => e.code === "invalid_signature");
  await assert.rejects(verifyWebhook(delivery(secret), secret), (e) => e.code === "invalid_signature");
});

test("verifyWebhook accepts any of several secrets while rotating", async () => {
  assert.equal((await verifyWebhook(delivery(), ["old_secret_value_1", secret])).event_id, "evt_1");
});

test("verifyWebhook works with Node-style headers and a parsed or raw body", async () => {
  const headers = { authorization: `Bearer ${secret}`, "x-invitehook-event-id": "evt_1" };
  assert.equal((await verifyWebhook({ headers, body: event }, secret)).event_type, "entry.accepted");
  assert.equal((await verifyWebhook({ headers, body: JSON.stringify(event) }, secret)).event_id, "evt_1");
  assert.equal((await verifyWebhook({ headers: { Authorization: [`Bearer ${secret}`] }, body: new TextEncoder().encode(JSON.stringify(event)) }, secret)).event_id, "evt_1");
});

test("verifyWebhook refuses a body that isn't an event", async () => {
  await assert.rejects(verifyWebhook(delivery(undefined, "not json"), secret), (e) => e.code === "invalid_payload");
  await assert.rejects(verifyWebhook(delivery(undefined, "{}"), secret), (e) => e.code === "invalid_payload");
});

test("isAuthentic and the env secret", async () => {
  process.env.INVITEHOOK_WEBHOOK_SECRET = secret;
  try {
    assert.equal(await isAuthentic(new Headers({ authorization: `Bearer ${secret}` })), true);
    assert.equal(await isAuthentic(new Headers({ authorization: "Bearer x" })), false);
  } finally {
    delete process.env.INVITEHOOK_WEBHOOK_SECRET;
  }
  // No secret: building the handler is fine (import time); a delivery answers 500 so it retries.
  const handle = webhookHandler({ on: {} });
  const res = await handle(delivery());
  assert.equal(res.status, 500);
});

test("webhookHandler dispatches by type and answers 200", async () => {
  const seen = [];
  const handle = webhookHandler({
    secret,
    onEvent: (e) => seen.push(`any:${e.event_type}`),
    on: { "entry.accepted": (e) => seen.push(`accepted:${e.data.email}`), "entry.rejected": () => seen.push("wrong") },
  });
  const res = await handle(delivery());
  assert.equal(res.status, 200);
  assert.deepEqual(seen, ["any:entry.accepted", "accepted:ada@x.io"]);
});

test("webhookHandler answers 401, 400, and 500 when a handler throws", async () => {
  const errors = [];
  const handle = webhookHandler({ secret, on: { "entry.accepted": () => { throw new Error("db down"); } }, onError: (e) => errors.push(e.message) });
  assert.equal((await handle(delivery("Bearer bad"))).status, 401);
  assert.equal((await handle(delivery(undefined, "nope"))).status, 400);
  assert.equal((await handle(delivery())).status, 500);
  assert.deepEqual(errors, ["db down"]);
});

test("webhookHandler skips duplicates and marks only after success", async () => {
  const handled = new Set();
  let runs = 0;
  let fail = true;
  const handle = webhookHandler({
    secret,
    isDuplicate: (id) => handled.has(id),
    markHandled: (id) => handled.add(id),
    on: { "entry.accepted": () => { runs++; if (fail) throw new Error("first try fails"); } },
    onError: () => {},
  });
  assert.equal((await handle(delivery())).status, 500);
  assert.equal(handled.size, 0, "a failed attempt is not marked");
  fail = false;
  assert.equal((await handle(delivery())).status, 200);
  const dup = await handle(delivery());
  assert.deepEqual(await dup.json(), { ok: true, duplicate: true });
  assert.equal(runs, 2);
});

test("webhookHandler still answers 500 when onError itself throws or rejects", async () => {
  const failing = { "entry.accepted": () => { throw new Error("db down"); } };
  const quiet = console.error;
  console.error = () => {};
  try {
    const rejects = webhookHandler({ secret, on: failing, onError: async () => { throw new Error("reporter down"); } });
    assert.equal((await rejects(delivery())).status, 500);
    const throws = webhookHandler({ secret, on: failing, onError: () => { throw new Error("reporter down"); } });
    assert.equal((await throws(delivery())).status, 500);
  } finally {
    console.error = quiet;
  }
});
