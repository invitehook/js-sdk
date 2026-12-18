import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mergedPrs, bumpOf, highest, nextVersion, pinCdn, plan, prNumbers, releaseSections, stamp, VERSION_FILES } from "./release.mjs";

test("bumpOf reads the version headers; the highest wins", () => {
  for (const [body, bump] of [
    ["## New Major Release\n\nx", "major"],
    ["## Breaking Change", "minor"],
    ["## New Feature\nbody", "minor"],
    ["## Fixes", "patch"],
    ["## Changes", "patch"],
    ["## Chores", "patch"],
    ["intro\n\n## fixes  \n", "patch"],
  ]) assert.equal(bumpOf(body), bump, body);
  assert.equal(bumpOf("## Fixes\n\n## New Feature\n\n## Chores"), "minor");
});

test("bumpOf is null without a header; Dependabot is always a patch", () => {
  assert.equal(bumpOf("## Summary\n\nfixes a thing\n### New Feature"), null);
  assert.equal(bumpOf(null), null);
  assert.equal(bumpOf("## New Feature", "dependabot[bot]"), "patch");
});

test("nextVersion starts at 0.1.0 and bumps", () => {
  assert.equal(nextVersion(null, "major"), "0.1.0");
  assert.equal(nextVersion("0.3.4", "patch"), "0.3.5");
  assert.equal(nextVersion("0.3.4", "minor"), "0.4.0");
  assert.equal(nextVersion("0.3.4", "major"), "1.0.0");
  assert.throws(() => nextVersion("v0.3.0", "patch"));
  assert.equal(highest([]), "patch");
});

test("prNumbers reads squash and merge commits, newest first, once each", () => {
  assert.deepEqual(
    prNumbers(["Y-2 fix (#72)", "direct commit", "Merge pull request #70 from x/y", "Y-1 feature (#71)", "revert (#72)"]),
    [72, 70, 71],
  );
});

test("releaseSections keeps only the version sections and drops the signature", () => {
  const body = "## New Feature\n\n- a\n\n## Test plan\n\n- [ ] b\n\n## Chores\n\n- c\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)";
  assert.equal(releaseSections(body), "### New Feature\n\n- a\n\n### Chores\n\n- c");
});

test("plan: everything since the previous tag; the first release has notes too", () => {
  const pr = (number, body, author = "ArkadioG") => ({ number, title: `Y-${number} change`, body, author });
  const next = plan("0.1.0", [pr(3, "## Fixes\n\n- f"), pr(2, null), pr(4, "## New Feature\n\n- n")]);
  assert.equal(next.version, "0.2.0");
  assert.equal(next.range, "#2..#4");
  assert.deepEqual(next.missing, [2]);
  assert.match(next.notes, /^Changes since 0\.1\.0/);
  assert.match(next.notes, /## Y-2 change \(#2\)\n\n_No release notes._/);
  const first = plan(null, [pr(1, "## New Feature\n\n- the SDK")]);
  assert.equal(first.version, "0.1.0");
  assert.match(first.notes, /## Y-1 change \(#1\)\n\n### New Feature\n\n- the SDK/);
});

test("pinCdn pins bare and pinned esm.sh URLs, nothing else", () => {
  const text = 'src="https://esm.sh/invitehook/elements" and https://esm.sh/invitehook@0.1.0/elements, not esm.sh/invitehookx/';
  assert.equal(
    pinCdn(text, "1.2.3"),
    'src="https://esm.sh/invitehook@1.2.3/elements" and https://esm.sh/invitehook@1.2.3/elements, not esm.sh/invitehookx/',
  );
});

test("stamp writes the version into every file that ships, and refuses a non-version", () => {
  const root = mkdtempSync(join(tmpdir(), "ih-stamp-"));
  const repo = new URL("..", import.meta.url).pathname;
  for (const file of [...VERSION_FILES.json, VERSION_FILES.ts, ...VERSION_FILES.pinned]) {
    cpSync(join(repo, file), join(root, file), { recursive: true });
  }
  stamp(root, "4.5.6");
  for (const file of VERSION_FILES.json) assert.equal(JSON.parse(readFileSync(join(root, file), "utf8")).version, "4.5.6", file);
  assert.match(readFileSync(join(root, VERSION_FILES.ts), "utf8"), /export const VERSION = "4\.5\.6";/);
  // The scoped package keeps workspace:*; pnpm pack turns it into 4.5.6.
  assert.equal(JSON.parse(readFileSync(join(root, "packages/scoped/package.json"), "utf8")).dependencies.invitehook, "workspace:*");
  for (const file of VERSION_FILES.pinned) {
    const text = readFileSync(join(root, file), "utf8");
    assert.ok(!/esm\.sh\/invitehook\/|esm\.sh\/invitehook@(?!4\.5\.6\/)/.test(text), file);
  }
  assert.throws(() => stamp(root, "v1.0.0"));
});

test("mergedPrs counts a PR only when GitHub says that commit merged it", async () => {
  const github = {
    9: { number: 9, title: "Y-9 real", body: "## Fixes", author: "a", mergeCommitSha: "sha9" },
    5: { number: 5, title: "Y-5 someone else's", body: "## New Major Release", author: "b", mergeCommitSha: "sha5" },
    7: { number: 7, title: "Y-7 never merged", body: "## New Major Release", author: "c", mergeCommitSha: null },
  };
  const prs = await mergedPrs(
    [
      { sha: "sha9", subject: "Y-9 real (#9)" },
      { sha: "shaX", subject: "Y-10 sneaky (#5)" }, // names #5, which another commit merged
      { sha: "shaY", subject: "Y-11 also sneaky (#7)" }, // names an unmerged PR
    ],
    async (n) => github[n],
  );
  assert.deepEqual(prs.map((p) => p.number), [9]);
});
