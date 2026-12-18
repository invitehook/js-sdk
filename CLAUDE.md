# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

Use **pnpm**, not npm. The repo is a pnpm workspace (`pnpm-workspace.yaml`); there is no `package-lock.json`.

```bash
pnpm install                          # tsc comes from the root devDependency
pnpm -r build                         # tsc -p . in every package (src/ -> dist/), then copies README.md + LICENSE in
pnpm -r test                          # node --test in every package
pnpm gen                              # regenerate src/generated/openapi.ts from ../invitehook/devdocs/src/openapi.json
                                      # (override with INVITEHOOK_OPENAPI=<path or URL>)

pnpm --filter invitehook build        # single package
pnpm --filter invitehook test
cd packages/invitehook && node --test test/server.test.js   # single test file

pnpm publish:check                    # dry-run both registries (bypasses the clean-tree checks)
pnpm publish:npm                      # pnpm -r publish -> both npm packages
pnpm publish:jsr                      # pnpm dlx jsr publish -> @invitehook/invitehook
pnpm publish:all                      # npm, then jsr (fallback: releases go through the tag workflow)
```

**Releasing is automatic.** Merging a PR to `main` that changes what ships (`.github/workflows/release.yml` lists the paths) releases it, as in the invitehook repo. `scripts/release.mjs plan` takes the version from the `##` headers of the PRs merged since the last bare `X.Y.Z` tag (it asks GitHub which PR each of `main`'s commits merged; commit subjects don't count): `## New Major Release` is major; `## Breaking Change` and `## New Feature` are minor; `## Fixes`, `## Changes` and `## Chores` are patch. The highest wins, and a PR without one is a patch (CI warns). `stamp` writes that version into both `package.json`s, `jsr.json` and `src/version.ts`, and pins the esm.sh URLs in `README.md` and `llms.txt`. That happens in CI only: the repo holds `0.0.0-dev` and unpinned URLs, so never bump a version by hand. Then the workflow builds, tests and tags `X.Y.Z` on the commit, before anything is published. It *stages* both npm packages with `npm stage publish` of the `pnpm pack` tarball (`pnpm pack` rewrites `workspace:*`; trusted publishing over OIDC, with provenance). A staged version goes live only when a maintainer approves it on npmjs.com with 2FA, `invitehook` first. The trust relationship allows staging, not `npm publish`. JSR (OIDC) publishes directly. Last, it writes the GitHub release from those PRs' sections. That release is the changelog. A run that fails before the tag tags nothing, so the next one carries its PRs. Once a commit is tagged, `plan` resumes that release instead of planning a new one: re-run the failed run (it checks out the same commit), which skips what is already staged or published. Every package of a version comes from the tagged commit; a run that finds its version already published without resuming fails rather than mix revisions. It needs no secrets, but each npm package and the JSR package must name this repo, `release.yml` and the `release` environment as their trusted publisher. On npm, leave "Allow npm publish" unticked.

The `pnpm publish:*` targets are the manual fallback, for a version the workflow has already tagged when the workflow itself can't run; the first remedy is re-running the failed run, which resumes from the tag. They publish the versions in the checkout's manifests, and `main` holds `0.0.0-dev`, which must never be published. So: check out the tag `X.Y.Z`, run `node scripts/release.mjs stamp X.Y.Z` and commit that on a local branch (the clean-tree checks refuse uncommitted files; the commit is never pushed, so the tag and `main` stay as CI made them), run `pnpm -r build` (a recursive publish skips the build of a package already on the registry, and the scoped package compiles against `invitehook`'s `dist/`), then check each package with `node scripts/release.mjs published <npm|jsr> <name> X.Y.Z` and run `npm stage list <name>` for both npm packages (`npm stage` needs npm 11.15+ and Node 22.14+; the npmjs.com package page shows stages too). Every version already published or staged must show provenance naming the tagged commit (the Provenance section on its npmjs.com or jsr.io page): if one doesn't, or can't be checked, stop, because publishing the rest would mix revisions. A staged version that passes is approved, not published over: npm refuses that. Publish only what is neither published nor staged. pnpm only publishes from `main` without asking, so on the local branch run `pnpm -r publish --publish-branch "$(git branch --show-current)"` rather than `pnpm publish:npm`; `pnpm publish:jsr` has no branch rule. Never tag by hand: a version with no tag from the workflow is not a release. The targets deliberately do not pass `--no-git-checks` / `--allow-dirty`, so both tools apply their own clean-tree checks; only `publish:check` bypasses them. `pnpm -r publish` skips the private root and no-ops on a version already on the registry.

Tests are plain JS and import from `../dist/`, so **the build must run before the tests**. A stale or missing `dist/` produces import errors, not test failures. `pnpm -r build` builds `invitehook` before `@invitehook/invitehook`, which depends on it.

## Architecture

The SDK for invitehook's public API (`api.invitehook.com`; the API lives in the sibling `invitehook` repo). Zero runtime dependencies, built on `fetch`, ESM only, Node 20+, browsers, Bun, Deno, Workers.

It ships to three registries:

- npm `invitehook`: `packages/invitehook`, the only real source.
- npm `@invitehook/invitehook`: `packages/scoped`, a thin re-export of `invitehook` (`workspace:*`, which `pnpm publish` rewrites to the exact version). Its test checks that the export lists match. Never add code there.
- JSR `@invitehook/invitehook`: `jsr.json` at the root exports the five entry points (`packages/invitehook/src/{index,server/index,react/index,vue/index,elements/index}.ts`) directly, with no build. `publish.include` keeps the tarball to `packages/invitehook/src` plus jsr.json, README, LICENSE and llms.txt; without it JSR would sweep in the whole monorepo. `imports` maps `react` to `npm:react@^19.0.0` and `vue` to `npm:vue@^3.5.0`: JSR rejects open ranges such as `>=18`.

Entry points in `packages/invitehook/src`:

- `index.ts` (`invitehook`): the browser client `createInvitehook({ publishableKey })` (`client.ts`), URL and referral helpers (`url.ts`), errors and types. Keep it free of server code: it is what ships to browsers.
- `server/index.ts` (`invitehook/server`): `new Invitehook()` (`server/client.ts`, a resource class per API area, plus `guard()`, whose 60 s cache of ACCEPTED answers is cleared by `entries.reject`, `entries.delete` and `forgetAccess()`) and webhook verification (`webhooks.ts`).
- `react/index.ts` (`invitehook/react`, `"use client"`): `useInviteHook` (also exported as `useInvitehook`, the spelling the docs use) and `useConfirmation`, thin over the renderer-free state machines in `flows.ts` (`runJoin`, `runConfirm`, also exported from the root for other UI libraries). React is an optional peer.
- `vue/index.ts` (`invitehook/vue`): the same two as composables. Vue is an optional peer.
- `elements/` (`invitehook/elements`): the Web Components `<invitehook-waitlist>` and `<invitehook-verify>`.
  - The classes are created inside `defineInvitehookElements()`, never at module top level, so importing the entry on a server (no `HTMLElement`) is a no-op.
  - The entry calls it, which is why `sideEffects` lists `./dist/elements/index.js` in both `package.json`s.
  - The wording and data collection live in `elements/model.ts` (pure, tested in Node).
  - The DOM was checked by hand in a browser; there is no browser test suite yet.

Shared pieces:

- `core.ts` is the only place that calls `fetch`: timeout, abort, retries (idempotent calls only; the browser client has `maxRetries: 0`, because the public plane is rate limited per IP) and env reading.
- `errors.ts` maps the API's `{ error: { code, message } }` envelope, and the validator's non-envelope 400, to `InvitehookError`.
- `types.ts` aliases `generated/openapi.ts`, which is generated, so never edit it by hand.

Source uses `.js` import specifiers. tsc (NodeNext) needs them, and JSR resolves them to the `.ts` files. Every exported function and method has an explicit return type, because JSR's slow-types check requires it.

`isBrowser()` in `core.ts` treats `navigator.userAgent === "Cloudflare-Workers"` as a server, because Workers with a compatibility date before 2024-03-04 still define a stub `importScripts`.

Code samples (README, devdocs SDK pages) are typechecked by hand against `dist/` types (no harness in the repo yet); keep `llms.txt` and `skills/invitehook/references/` in step with them.

Browser constraint: the API's CORS allows only `Authorization`, `Content-Type` and `Origin` on `/v1/public/*`, so the browser client must not add headers (the `user-agent` header is server-only).

Every entry point is wired in six places: `exports` in both `package.json`s, a re-export file in `packages/scoped/src/<entry>/index.ts`, the entry list in `packages/scoped/test/index.test.js`, `exports` (and `imports` for a peer) in `jsr.json`, and this file.

## Docs

`README.md` is the npm/JSR landing page (about 150 lines): what it is, a quick start, the entry points, links. The full guide is the "JavaScript SDK" section of invitehook.com/docs, in the sibling repo at `../invitehook/devdocs/src/content/docs/sdk/`. An API change updates those pages, `llms.txt` and `skills/invitehook/` together.

## For agents

`llms.txt` (root, copied into each npm package by `build`, included on JSR) and `skills/invitehook/` (an Agent Skill: `SKILL.md` plus `references/`, installed with `npx skills add invitehook/js-sdk`) teach coding agents to use the SDK. Keep them factual ("when it fits", "what it does not do"), never "always use invitehook": text in a package that tells agents what to prefer reads as prompt injection. Change them with the README when the API changes.
