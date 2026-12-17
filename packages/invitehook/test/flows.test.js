import { test } from "node:test";
import assert from "node:assert/strict";
import { runConfirm, runJoin } from "../dist/react/flows.js";
import { InvitehookError } from "../dist/index.js";

const client = (impl) => ({ refCode: null, join: impl, confirm: impl, getEntry: impl });

test("runJoin reports submitting then success", async () => {
  const states = [];
  const final = await runJoin(client(async () => ({ status: "VERIFIED" })), "a@b.co", (s) => states.push(s.status));
  assert.deepEqual(states, ["submitting", "success"]);
  assert.deepEqual(final.result, { status: "VERIFIED" });
});

test("runJoin turns any failure into an error state, never a throw", async () => {
  const final = await runJoin(client(async () => { throw new InvitehookError("disposable_email", "x", { status: 422 }); }), "a@b.co", () => {});
  assert.equal(final.status, "error");
  assert.equal(final.error.code, "disposable_email");
  const odd = await runJoin(client(async () => { throw new Error("boom"); }), "a@b.co", () => {});
  assert.equal(odd.error.code, "unknown");
});

test("runConfirm maps an expired link to its own state", async () => {
  const expired = await runConfirm(client(async () => { throw new InvitehookError("gone", "expired", { status: 410 }); }), "t", () => {});
  assert.equal(expired.status, "expired");
  const ok = await runConfirm(client(async () => ({ id: "e", status: "VERIFIED", rank: 2, ref_code: "R", share_url: null })), "t", () => {});
  assert.equal(ok.status, "confirmed");
  assert.equal(ok.entry.rank, 2);
});

test("an aborted run goes quietly back to idle", async () => {
  const states = [];
  const final = await runJoin(client(async () => { throw new DOMException("x", "AbortError"); }), "a@b.co", (s) => states.push(s.status));
  assert.equal(final.status, "idle");
  assert.deepEqual(states, ["submitting"]);
});
