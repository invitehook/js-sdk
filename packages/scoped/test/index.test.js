import { test } from "node:test";
import assert from "node:assert/strict";

// The scoped package is a thin re-export: it must expose exactly what invitehook does.
for (const sub of ["", "/server", "/react", "/elements", "/vue"]) {
  test(`@invitehook/invitehook${sub} re-exports invitehook${sub}`, async () => {
    const scoped = await import(`../dist${sub}/index.js`);
    const original = await import(`invitehook${sub}`);
    assert.deepEqual(Object.keys(scoped).sort(), Object.keys(original).sort());
    for (const key of Object.keys(original)) assert.equal(scoped[key], original[key], key);
  });
}
