# Changelog

## 0.1.0 (2026-12-17)

First release. The same code ships as `invitehook` and `@invitehook/invitehook` on npm, and as `@invitehook/js-sdk` on JSR.

- `invitehook`: `createInvitehook({ publishableKey })` with `join`, `confirm` and `getEntry`. `?ref=` is captured and remembered for 30 days; the first link wins. Also includes share-link and URL helpers.
- `invitehook/server`: `new Invitehook()` with:
  - `access` (the login gate);
  - `entries` (list, iterate across pages, find by email, accept, reject, delete, export as a stream);
  - `codes`, `partners`, `settings`, `email` and webhook deliveries;
  - `join` and `confirm` from your server.
- Webhooks: `webhookHandler` for Fetch runtimes, and `verifyWebhook` for Express and Node. The secret is compared in constant time, and you can pass several secrets while rotating.
- `invitehook/elements`: `<invitehook-waitlist>` and `<invitehook-verify>`, Web Components for plain HTML, Astro, Nuxt and Vue, Svelte and React 19.
  - Theme them with CSS custom properties and `::part()`.
  - They fire `invitehook:joined`, `invitehook:confirmed` and `invitehook:error` events.
  - Importing them on a server does nothing.
- `invitehook/react`: `useInviteHook` (the join form) and `useConfirmation` (the verify page). Both are SSR-safe.
- `invitehook/vue`: the same two as Vue composables, SSR-safe in Nuxt.
- Both hooks are also exported as `useInvitehook`, matching `createInvitehook` and `Invitehook`.
- `guard()` is the login gate for middleware. It caches `ACCEPTED` answers for 60 s. A reject or delete through the same client clears the cache, and `forgetAccess()` clears it for changes made elsewhere. The README has recipes for Next.js, Astro, Nuxt, SvelteKit and Express.
- For coding agents: an `llms.txt` ships in the package, and an installable agent skill (`npx skills add invitehook/js-sdk`) lives in `skills/invitehook`.
- `InvitehookError`, with a stable `code`, `status`, `requestId`, `userMessage` and `retryable`. `timeoutMs` covers each attempt, reading the answer included; the server client retries network errors, timeouts and 5xx on calls that are safe to repeat.
- Types are generated from invitehook's public OpenAPI document.
- Docs: the full guide is at https://invitehook.com/docs/sdk/, including recipes for Clerk, Auth.js, Supabase and Logto.
