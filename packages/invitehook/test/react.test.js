import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { useConfirmation, useInviteHook } from "../dist/react/index.js";
import { mockFetch } from "./helpers.js";

// Server rendering must not touch window, localStorage or the network.
test("hooks render on the server without side effects", () => {
  const fetch = mockFetch({ status: 500, body: {} });
  function Form() {
    const { status, submitting, refCode } = useInviteHook({ publishableKey: "pk_x", fetch });
    return createElement("p", null, `${status}:${submitting}:${refCode}`);
  }
  function Verify() {
    const { status } = useConfirmation({ publishableKey: "pk_x", fetch, token: "t" });
    return createElement("p", null, status);
  }
  assert.equal(renderToString(createElement(Form)), "<p>idle:false:null</p>");
  assert.equal(renderToString(createElement(Verify)), "<p>idle</p>");
  assert.equal(fetch.calls.length, 0);
});
