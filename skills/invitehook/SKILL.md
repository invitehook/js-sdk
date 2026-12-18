---
name: invitehook
description: Add a waitlist, early access or invite-only signup to a web app with invitehook (npm package `invitehook`). Covers the join form, the email verify page with rank and referral share link, gating logins on the server, webhooks, invite/bypass codes and launch-day open registration, for plain HTML, Next.js/React, Astro, Nuxt/Vue, SvelteKit and Express. Use when the user asks for a waitlist, beta access, referral waitlist, invite codes, or to gate their app until people are let in, or when the project already depends on `invitehook`.
---

# invitehook

invitehook is a hosted waitlist API. The app keeps its UI and its auth provider; invitehook stores the list, emails through the project's own Plunk or Resend account, ranks the queue, records referrals and codes, answers "may this user in?" at login, and posts webhooks. The SDK is `invitehook` on npm.

It is not an auth provider: keep the app's sign-in (Clerk, Auth.js, Supabase, Logto…) and gate after it.

## Before writing code

1. Check `package.json` for the framework (next, astro, nuxt, vue, @sveltejs/kit, express) and the auth provider.
2. Install: `npm i invitehook` (or the project's package manager).
3. Add env placeholders, never real values, and tell the user to fill them from https://app.invitehook.com (Settings → API keys):
   - `INVITEHOOK_SECRET_KEY=sk_…` server only.
   - The publishable key in the framework's public prefix: `NEXT_PUBLIC_INVITEHOOK_PUBLISHABLE_KEY`, `PUBLIC_INVITEHOOK_PUBLISHABLE_KEY` (Astro, SvelteKit), `NUXT_PUBLIC_INVITEHOOK_PUBLISHABLE_KEY`, `VITE_INVITEHOOK_PUBLISHABLE_KEY`.
   - `INVITEHOOK_WEBHOOK_SECRET` if webhooks are added.
   - Never put `sk_` in a public-prefixed variable or client code. The SDK throws if a secret key reaches a browser.

## The four pieces

Add what the user asked for; for "add a waitlist" do 1 and 2, and offer 3 and 4.

1. **Join form.** Default to the Web Component; it works in every framework:
   ```html
   <invitehook-waitlist publishable-key="pk_…"></invitehook-waitlist>
   ```
   with `import "invitehook/elements"` in client code. Use `useInvitehook` (React: `invitehook/react`, Vue: `invitehook/vue`) only when the user wants their own markup. Referral codes from `?ref=` are attached automatically.
2. **Verify page** at the URL the user will set as **Verify URL** in the console:
   ```html
   <invitehook-verify publishable-key="pk_…" share-url="https://THEIR_SITE/?ref={code}" join-url="/"></invitehook-verify>
   ```
3. **Login gate**, on the server, after auth: `new Invitehook().guard(email, { waitlistUrl, waitingUrl })`, redirect to `gate.redirectTo` when `!gate.allowed`. Put it in the framework's middleware.
4. **Webhooks**: `webhookHandler({ secret, on: { "entry.accepted": … } })` as a POST route (pass `secret` explicitly on Workers, Astro and SvelteKit); the user sets its URL and secret in Settings → Webhooks.

Per-framework code: `references/frameworks.md`. Server admin calls (accept, codes, partners, settings, export): `references/server.md`.

## Rules

- Gate on the server only. A client-side "guard" is not a gate.
- Pass `guard()` only the email from the auth provider's verified session. Never accept it from a request body or query, and never return the result to an unauthenticated caller.
- Create the server client once at module scope; in middleware use `new Invitehook({ maxRetries: 0, timeoutMs: 1500 })` and handle a thrown error (let in or keep out: ask the user).
- Branch on `status`: `ACCEPTED` let in; `VERIFIED` waiting (show `rank`); `PENDING_VERIFY` check inbox; `REJECTED`; `UNLISTED` send to the waitlist.
- Show `error.userMessage` from an `InvitehookError` to people; log `error.code` and `error.requestId`.
- Webhooks: deduplicate on `event_id` (`isDuplicate`/`markHandled`), do the work, then answer 2xx; throwing makes invitehook retry.
- Pin CDN URLs to the version you tested (`https://esm.sh/invitehook@<version>/elements`, the version from `npm view invitehook version`).
- Don't invent API routes or fields; the SDK's types (generated from the API) are the reference.

## After writing code, tell the user

1. Create a project at https://app.invitehook.com and fill the env vars.
2. In Settings, set Verify URL to the verify page, and the Webhook URL and secret if added.
3. Connect Plunk or Resend in Settings → Email and install the templates before turning on email verification (until then joins are confirmed without email).
4. On launch day, `access_mode: "open"` lets everyone in; it is permanent.

Full docs: https://invitehook.com/docs/sdk/ (getting the verified email from Clerk, Auth.js, Supabase or Logto: https://invitehook.com/docs/sdk/auth-providers/)
