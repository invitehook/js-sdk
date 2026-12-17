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
pnpm publish:jsr                      # pnpm dlx jsr publish -> @invitehook/js-sdk
pnpm publish:all                      # npm, then jsr
```

The real publish targets deliberately do not pass `--no-git-checks` / `--allow-dirty`, so both tools apply their own clean-tree checks; only `publish:check` bypasses them. `pnpm -r publish` skips the private root and no-ops on a version already on the registry, so it is safe to re-run. A release bumps the version in four places: both `package.json`s, `jsr.json` and `src/version.ts` (a test checks the last against its `package.json`).

Tests are plain JS and import from `../dist/`, so **the build must run before the tests**. A stale or missing `dist/` produces import errors, not test failures. `pnpm -r build` builds `invitehook` before `@invitehook/invitehook`, which depends on it.

## Architecture

The SDK for invitehook's public API (`api.invitehook.com`; the API lives in the sibling `invitehook` repo). Zero runtime dependencies, built on `fetch`, ESM only, Node 20+, browsers, Bun, Deno, Workers.

It ships to three registries:

- npm `invitehook`: `packages/invitehook`, the only real source.
- npm `@invitehook/invitehook`: `packages/scoped`, a thin re-export of `invitehook` (`workspace:*`, which `pnpm publish` rewrites to the exact version). Its test checks that the export lists match. Never add code there.
- JSR `@invitehook/js-sdk`: `jsr.json` at the root exports `packages/invitehook/src/{index,server/index,react/index}.ts` directly (no build). `publish.include` keeps the tarball to those files plus README, LICENSE and jsr.json, without which JSR would sweep in the whole monorepo. `imports` maps `react` to `npm:react@^19.0.0`: JSR rejects open ranges such as `>=18`.

Entry points in `packages/invitehook/src`:

- `index.ts` (`invitehook`): the browser client `createInvitehook({ publishableKey })` (`client.ts`), URL and referral helpers (`url.ts`), errors and types. Keep it free of server code: it is what ships to browsers.
- `server/index.ts` (`invitehook/server`): `new Invitehook()` (`server/client.ts`, a resource class per API area) and webhook verification (`webhooks.ts`).
- `react/index.ts` (`invitehook/react`, `"use client"`): `useInviteHook` and `useConfirmation`, thin over the renderer-free state machines in `react/flows.ts`. React is an optional peer.

Shared pieces:

- `core.ts` is the only place that calls `fetch`: timeout, abort, retries (idempotent calls only; the browser client has `maxRetries: 0`, because the public plane is rate limited per IP) and env reading.
- `errors.ts` maps the API's `{ error: { code, message } }` envelope, and the validator's non-envelope 400, to `InvitehookError`.
- `types.ts` aliases `generated/openapi.ts`, which is generated, so never edit it by hand.

Source uses `.js` import specifiers. tsc (NodeNext) needs them, and JSR resolves them to the `.ts` files. Every exported function and method has an explicit return type, because JSR's slow-types check requires it.

Browser constraint: the API's CORS allows only `Authorization`, `Content-Type` and `Origin` on `/v1/public/*`, so the browser client must not add headers (the `user-agent` header is server-only).
