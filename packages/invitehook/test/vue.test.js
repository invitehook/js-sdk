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
