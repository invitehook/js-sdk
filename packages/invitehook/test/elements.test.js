import { test } from "node:test";
import assert from "node:assert/strict";

test("importing invitehook/elements on a server is a no-op, not a crash", async () => {
  assert.equal(typeof globalThis.HTMLElement, "undefined");
  const m = await import("../dist/elements/index.js");
  assert.equal(typeof m.defineInvitehookElements, "function");
  m.defineInvitehookElements(); // again: still nothing to do
});

test("success copy per join status, with overrides", async () => {
  const { successCopy } = await import("../dist/elements/index.js");
  assert.equal(successCopy("PENDING_VERIFY").title, "Almost there");
  assert.equal(successCopy("VERIFIED").title, "You're on the list");
  assert.equal(successCopy("ACCEPTED").title, "You're in");
  assert.deepEqual(successCopy("VERIFIED", { VERIFIED: { title: "Nice", text: "" } }), {
    title: "Nice",
    text: "We'll email you when it's your turn.",
  });
});

test("ordinal", async () => {
  const { ordinal } = await import("../dist/elements/index.js");
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 101, 111].map(ordinal), [
    "1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "101st", "111th",
  ]);
});

test("collectData turns extra fields into the join's data", async () => {
  const { collectData } = await import("../dist/elements/index.js");
  assert.deepEqual(
    collectData([
      { name: "company", value: " Acme " },
      { name: "empty", value: "  " },
      { name: "agree", value: "on", type: "checkbox", checked: false },
      { name: "plan", value: "pro", type: "radio", checked: true },
      { name: "plan", value: "free", type: "radio", checked: false },
      { name: "off", value: "x", disabled: true },
      { name: "", value: "nameless" },
    ]),
    { company: "Acme", agree: false, plan: "pro" },
  );
  assert.equal(collectData([]), undefined);
});
