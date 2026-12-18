import { test } from "node:test";
import assert from "node:assert/strict";
import { useConfirmation, useInviteHook } from "../dist/vue/index.js";
import { mockFetch } from "./helpers.js";

test("useInviteHook drives refs through a join, outside a component too", async () => {
  const fetch = mockFetch({ status: 202, body: { status: "PENDING_VERIFY" } });
  const h = useInviteHook({ publishableKey: "pk_x", fetch });
  assert.equal(h.status.value, "idle");
  const p = h.join("a@b.co");
  assert.equal(h.submitting.value, true);
  await p;
  assert.equal(h.status.value, "success");
  assert.deepEqual(h.result.value, { status: "PENDING_VERIFY" });
  h.reset();
  assert.equal(h.status.value, "idle");
});

test("useInviteHook exposes the error with a userMessage", async () => {
  const fetch = mockFetch({ status: 422, body: { error: { code: "disposable_email", message: "x" } } });
  const h = useInviteHook({ publishableKey: "pk_x", fetch });
  await h.join("a@mailinator.com");
  assert.equal(h.status.value, "error");
  assert.match(h.error.value.userMessage, /permanent email/);
});

test("useConfirmation outside a component confirms only when asked", async () => {
  const fetch = mockFetch({ status: 410, body: { error: { code: "gone", message: "expired" } } });
  const c = useConfirmation({ publishableKey: "pk_x", fetch });
  assert.equal(fetch.calls.length, 0);
  await c.confirm("tok");
  assert.equal(c.status.value, "expired");
});

test("useConfirmation: a late answer to an older confirm() never writes state", async () => {
  const { watch } = await import("vue");
  let releaseA;
  const fetch = mockFetch(
    () => new Promise((r) => (releaseA = () => r(new Response(JSON.stringify({ id: "a", rank: 1, ref_code: null }), { status: 200 })))),
    { body: { id: "b", rank: 2, ref_code: null } },
  );
  const h = useConfirmation({ publishableKey: "pk_x", fetch, auto: false });
  const a = h.confirm("tok_a");
  await h.confirm("tok_b");
  releaseA();
  await a;
  assert.equal(h.entry.value.id, "b");
  // A sync watcher that starts a newer confirm() mid-publish stops the older one's later writes.
  const f2 = mockFetch({ body: { id: "c", rank: 3, ref_code: null } }, () => new Promise(() => {}));
  const h2 = useConfirmation({ publishableKey: "pk_x", fetch: f2, auto: false });
  let restarted = false;
  watch(h2.status, (s) => {
    if (s === "confirmed" && !restarted) {
      restarted = true;
      void h2.confirm("tok_d");
    }
  }, { flush: "sync" });
  await h2.confirm("tok_c");
  assert.equal(h2.entry.value, null); // the older call's entry was not written after the restart
});
