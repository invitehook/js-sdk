# invitehook

The official JavaScript SDK for [invitehook](https://invitehook.com), a hosted waitlist for your product.

People leave their email on your landing page, confirm it, and see their place in line. When you're ready, you let them into your app, a few at a time or everyone at once. invitehook stores the list, sends the emails through your own email provider, counts referrals, and tells your server who may sign in. This package is the code for the places that talk to it: your landing page, your app's login, and (optionally) a webhook.

[![npm](https://img.shields.io/npm/v/invitehook)](https://www.npmjs.com/package/invitehook)
[![JSR](https://jsr.io/badges/@invitehook/js-sdk)](https://jsr.io/@invitehook/js-sdk)
[![license](https://img.shields.io/npm/l/invitehook)](./LICENSE)

```bash
npm i invitehook
```

## Contents

- [How it works](#how-it-works)
- [Before you start](#before-you-start)
- [Quick start](#quick-start)
- [Entry points](#entry-points)
- [Browser client: `invitehook`](#browser-client-invitehook)
- [Drop-in components: `invitehook/elements`](#drop-in-components-invitehookelements)
- [React hooks: `invitehook/react`](#react-hooks-invitehookreact)
- [Vue composables: `invitehook/vue`](#vue-composables-invitehookvue)
- [Server client: `invitehook/server`](#server-client-invitehookserver)
- [Webhooks](#webhooks)
- [Errors](#errors)
- [Configuration](#configuration)
- [Production checklist](#production-checklist)
- [Testing](#testing)
- [Framework guides](#framework-guides)
- [AI coding assistants](#ai-coding-assistants)
- [TypeScript](#typescript)
- [Versioning](#versioning)

## How it works

1. **Someone joins** on your landing page. If email verification is on, they get a confirmation email.
2. **They click the link** and land on your verify page, which confirms the address and shows their place in line and a link to share. Each friend who joins through that link moves them up.
3. **You let them in**, with the Accept button in the [console](https://app.invitehook.com), from code, with a bypass code, or for everyone on launch day.
4. **They sign in to your app.** Your auth provider (Clerk, Auth.js, Supabase…) signs them in; your server asks invitehook whether they're let in yet, and sends them to the waitlist if not.

Each person on the list has a status:

| Status | Means |
| --- | --- |
| `PENDING_VERIFY` | Joined, hasn't clicked the confirmation link yet |
| `VERIFIED` | On the list and waiting. Has a `rank`: their place in line |
| `ACCEPTED` | Let in |
| `REJECTED` | You turned them down |
| `UNLISTED` | This email never joined (only `access()` answers this) |

invitehook does not sign anyone in and does not host your waitlist page. Your app keeps both.

## Before you start

1. Sign up at [app.invitehook.com](https://app.invitehook.com) and create a project.
2. Copy its two keys from **Settings → API keys**:

   | Key | Looks like | Where it goes | What it can do |
   | --- | --- | --- | --- |
   | Publishable | `pk_…` | Your site's JavaScript. Safe to expose. | Join, confirm, and read one entry |
   | Secret | `sk_…` | Your server only. Never in browser code. | Everything in the project |

3. Put them in your env file (`.env.local` in Next.js, `.env` elsewhere). Only the publishable key gets your framework's public prefix:

   | Framework | Publishable key | Secret key |
   | --- | --- | --- |
   | Next.js | `NEXT_PUBLIC_INVITEHOOK_PUBLISHABLE_KEY` | `INVITEHOOK_SECRET_KEY` |
   | Astro, SvelteKit | `PUBLIC_INVITEHOOK_PUBLISHABLE_KEY` | `INVITEHOOK_SECRET_KEY` |
   | Nuxt | `NUXT_PUBLIC_INVITEHOOK_PUBLISHABLE_KEY` | `NUXT_INVITEHOOK_SECRET_KEY` |
   | Vite | `VITE_INVITEHOOK_PUBLISHABLE_KEY` | (no server) |

4. **Emails.** A new project sends no email and takes joins without verification. To turn on confirmation emails, connect Plunk or Resend in **Settings → Email**, install the templates, set **Verify URL** to your verify page (for example `https://example.com/verify`), and switch on email verification.

The SDK enforces the key split: a secret key refuses to load in a browser, the server client refuses a publishable key, and each error says which key to use instead. A missing key is reported on the first call, not at import, so `next build` and Docker builds work without runtime secrets.

## Quick start

### 1. The join form

Paste this into any page. No build step needed:

```html
<script type="module" src="https://esm.sh/invitehook@0.1.0/elements"></script>
<invitehook-waitlist publishable-key="pk_…"></invitehook-waitlist>
```

That's a working form, with error messages, a success message for each status, and referral links. Pin the version in a CDN URL, as here, so a new release never changes your page without you. With a bundler, `npm i invitehook` and `import "invitehook/elements"` instead; [Drop-in components](#drop-in-components-invitehookelements) shows how for each framework. To build your own form, use the [React hooks](#react-hooks-invitehookreact), the [Vue composables](#vue-composables-invitehookvue) or the [browser client](#browser-client-invitehook).

### 2. The verify page

Only needed with email verification on. On the page you set as **Verify URL**:

```html
<script type="module" src="https://esm.sh/invitehook@0.1.0/elements"></script>
<invitehook-verify publishable-key="pk_…" share-url="https://example.com/?ref={code}" join-url="/"></invitehook-verify>
```

It confirms the address from the link's `?token=`, then shows "You're 12th in line" and the person's share link.

### 3. The login gate

On your server, after your auth provider has signed the person in. In Next.js:

```ts
// proxy.ts (middleware.ts before Next.js 16)
import { NextResponse, type NextRequest } from "next/server";
import { Invitehook } from "invitehook/server";

const invitehook = new Invitehook(); // reads INVITEHOOK_SECRET_KEY

export async function proxy(request: NextRequest) {
  const email = await getSignedInEmail(request); // from your auth provider, e.g. Clerk's auth()
  if (!email) return NextResponse.redirect(new URL("/sign-in", request.url));

  const gate = await invitehook.guard(email, { waitlistUrl: "/waitlist" });
  if (!gate.allowed) return NextResponse.redirect(new URL(gate.redirectTo ?? "/waitlist", request.url));
  return NextResponse.next();
}

export const config = { matcher: ["/app/:path*"] };
```

Other frameworks: [Framework guides](#framework-guides).

### 4. Webhooks (optional)

Skip this if you let people in from the console and need nothing to happen in your app when you do. Otherwise, handle the events invitehook posts to your server:

```ts
// app/api/invitehook/route.ts (Next.js)
import { webhookHandler } from "invitehook/server";

export const POST = webhookHandler({
  // reads INVITEHOOK_WEBHOOK_SECRET
  on: {
    "entry.accepted": async (event) => {
      console.log("let in:", event.data.email); // create their account, send a welcome email…
    },
  },
});
```

Deploy it, then in **Settings → Webhooks** set the URL (`https://example.com/api/invitehook`), generate a secret, and put the secret in `INVITEHOOK_WEBHOOK_SECRET`. The **Send test event** button checks the connection.

## Entry points

| Import | Runs in | Key | Use it for |
| --- | --- | --- | --- |
| `invitehook/elements` | Browser | `pk_` | The ready-made join form and verify page |
| `invitehook/react` | Browser (React 18, 19) | `pk_` | Your own join form and verify page in React |
| `invitehook/vue` | Browser (Vue 3, Nuxt) | `pk_` | The same in Vue |
| `invitehook` | Browser, server | `pk_` | The browser client, for any other UI library or plain JS |
| `invitehook/server` | Server only | `sk_` | The login gate, managing the list, and webhooks |

No runtime dependencies. It's built on `fetch` and runs in browsers, Node 20+, Bun, Deno and Cloudflare Workers. The browser client is about 3 KB gzipped and the components about 7 KB. Every request, response and webhook type is generated from invitehook's OpenAPI document.

`invitehook` and `@invitehook/invitehook` on npm are the same package. With Deno: `deno add jsr:@invitehook/js-sdk`, then import from `@invitehook/js-sdk`, `@invitehook/js-sdk/server` and so on.

## Browser client: `invitehook`

For building your own form in plain JavaScript or a UI library without its own adapter. React and Vue users usually want the [hooks](#react-hooks-invitehookreact) or [composables](#vue-composables-invitehookvue) instead.

```ts
import { createInvitehook } from "invitehook";

const invitehook = createInvitehook({
  publishableKey: "pk_…",
  shareUrl: "https://example.com/?ref={code}", // optional; defaults to your page's origin
});
```

### `join(email | input)`

```ts
const { status } = await invitehook.join("ada@example.com");
// "PENDING_VERIFY": check your inbox (email verification is on)
// "VERIFIED": you're on the list
// "ACCEPTED": you're in (open registration)

await invitehook.join({
  email: "ada@example.com",
  ref_code: "LAUNCH50",                // omit: taken from ?ref= or remembered; null: send none
  data: { company: "Acme", use: "…" }, // what they typed in your form (up to 8 KB)
  meta: { utm_source: "hn" },          // what you attach (up to 8 KB)
  marketing_consent: true,             // only if they actively opted in
});
```

- The answer is the same whether the address is new or already listed, so your form never reveals who is on your list.
- If the visitor arrived through a referral link (`?ref=K7Q2MXRT`), `join()` credits the referrer. The code is kept in `localStorage` (`invitehook:ref`) for 30 days, so it still counts if they sign up on another page. Pass `rememberRef: false` to `createInvitehook` to turn that off.
- If the code has expired or run out of uses, the visitor still joins, without the credit.

### `confirm(token?)`

On your verify page:

```ts
const entry = await invitehook.confirm(); // reads ?token= from the URL
entry.rank;      // 12, or null unless they're VERIFIED
entry.ref_code;  // "K7Q2MXRT": their own referral code, or null
entry.share_url; // "https://example.com/?ref=K7Q2MXRT", or null
```

- It's safe to call on page load. Mail scanners often open links first, and a token used twice returns the same entry.
- A link older than 24 hours throws an `InvitehookError` with `code === "gone"`.

### `getEntry(id, { token? })`

Reads one entry's status, rank and referral code.

### Referral helpers

```ts
import { refFromUrl, tokenFromUrl, shareLink, rememberRef, storedRef, forgetRef } from "invitehook";

shareLink("https://example.com/?ref={code}", "K7Q2MXRT"); // https://example.com/?ref=K7Q2MXRT
shareLink("https://example.com/start", "K7Q2MXRT");       // https://example.com/start?ref=K7Q2MXRT
```

### Other UI libraries

`runJoin` and `runConfirm` are the state machines behind the React hooks, with no React inside. Use them with Svelte, Solid or vanilla JS:

```ts
import { createInvitehook, runJoin } from "invitehook";

const invitehook = createInvitehook({ publishableKey: "pk_…" });
await runJoin(invitehook, email, (state) => render(state)); // idle → submitting → success | error
```

## Drop-in components: `invitehook/elements`

Two Web Components, `<invitehook-waitlist>` and `<invitehook-verify>`. They're standard HTML elements, so the markup is the same in every framework; only the import differs.

| Framework | Load the components |
| --- | --- |
| Plain HTML | `<script type="module" src="https://esm.sh/invitehook@0.1.0/elements"></script>` |
| Astro | Add `<script>import "invitehook/elements";</script>` to the page. Astro bundles it. |
| Nuxt | Create `plugins/invitehook.client.ts` containing `import "invitehook/elements"; export default defineNuxtPlugin(() => {});`, and add `vue: { compilerOptions: { isCustomElement: (tag) => tag.startsWith("invitehook-") } }` to `nuxt.config.ts`. |
| Vue + Vite | Pass the same `isCustomElement` to `vue({ template: { compilerOptions: … } })` in `vite.config.ts`, and `import "invitehook/elements"` in `main.ts`. |
| SvelteKit | `onMount(() => import("invitehook/elements"))` in `+page.svelte`. |
| Next.js, React 19 | `import "invitehook/elements"` in a `"use client"` component. For TypeScript, add the [JSX declaration](#typescript). |

Importing the components on a server does nothing, so the import is safe in SSR code.

### `<invitehook-waitlist>`

| Attribute | Default | |
| --- | --- | --- |
| `publishable-key` | required | Your `pk_…` key |
| `label`, `placeholder`, `button-label` | "Email", "you@example.com", "Join the waitlist" | The words on the form |
| `code-field` | off | Shows an "Invite code (optional)" field, prefilled from `?ref=` |
| `consent` | off | Text for a marketing-consent checkbox; sends `marketing_consent` |
| `success-url` | none | Go to this page after a successful join, instead of showing the success message |
| `pending-title`, `pending-text`, `verified-title`, `verified-text`, `accepted-title`, `accepted-text` | Built-in wording | The success message for each status |
| `invited-text` | "You were invited by a friend." | Shown when the visitor came through a referral link |
| `share-url`, `base-url` | your origin, `https://api.invitehook.com` | As in `createInvitehook` |

Your own fields go in `slot="fields"`; anything with a `name` is saved as the entry's `data`. Replace the whole success message with `slot="success"`:

```html
<invitehook-waitlist publishable-key="pk_…" consent="Send me product updates">
  <input slot="fields" name="company" placeholder="Company">
  <p slot="success">Thanks! Watch your inbox.</p>
</invitehook-waitlist>
```

The element reflects its state in a `state` attribute (`idle`, `submitting`, `success`, `error`) for styling, and has `submit()` and `reset()` methods.

### `<invitehook-verify>`

It confirms the address on page load (reading `?token=`, or a `token` attribute) and shows the person's place in line, their share link, a Copy button, and a Share button on phones.

| Attribute | |
| --- | --- |
| `publishable-key` | Required |
| `share-url` | The link people share, with `{code}` for their referral code |
| `join-url` | Where the "join again" link points when a link has expired or failed. Without it, no link is shown. |
| `confirmed-title`, `confirmed-text`, `accepted-title`, `accepted-text`, `share-text` | Change the wording |
| `manual` | Don't confirm on load; call `element.confirm()` yourself |

### Events

| Event | `detail` | Cancel it to… |
| --- | --- | --- |
| `invitehook:joined` | `{ status, email }` | Skip the `success-url` redirect |
| `invitehook:confirmed` | `{ entry }` | |
| `invitehook:error` | `{ error }` (an `InvitehookError`) | |

```js
document.addEventListener("invitehook:joined", (e) => analytics.track("waitlist_joined", { status: e.detail.status }));
```

### Styling

The components use your page's font and colours and follow dark mode. To restyle them, set CSS custom properties or use `::part()`:

```css
invitehook-waitlist {
  --ih-accent: #4f46e5;     /* button background */
  --ih-accent-ink: #fff;    /* button text */
  --ih-radius: 999px;
  --ih-border: #d4d4d8;
  --ih-error: #dc2626;
  --ih-gap: 0.75rem;
}
invitehook-waitlist::part(button) { text-transform: uppercase; }
```

Parts:

- `<invitehook-waitlist>`: `form`, `label`, `input`, `button`, `consent`, `invited`, `error`, `success`, `success-title` and `success-text`.
- `<invitehook-verify>`: `status`, `rank`, `title`, `text`, `share`, `share-link`, `button` and `join-again`.

To register the elements under other tag names, import `defineInvitehookElements` from `invitehook/elements` and call it with `{ waitlistTag, verifyTag }`.

## React hooks: `invitehook/react`

For your own markup in React 18 or 19. The hooks are SSR-safe and marked `"use client"`, so you can use them directly in Next.js.

### The join form

```tsx
"use client";
import { useInvitehook } from "invitehook/react";

export function Waitlist() {
  const { join, status, result, error, submitting, refCode } = useInvitehook({
    publishableKey: process.env.NEXT_PUBLIC_INVITEHOOK_PUBLISHABLE_KEY!,
  });

  if (status === "success") {
    return <p>{result?.status === "PENDING_VERIFY" ? "Check your inbox to confirm." : "You're on the list."}</p>;
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        join(String(new FormData(e.currentTarget).get("email")));
      }}
    >
      {refCode && <p>A friend invited you.</p>}
      <input name="email" type="email" required placeholder="you@company.com" />
      <button disabled={submitting}>{submitting ? "Joining…" : "Join the waitlist"}</button>
      {error && <p role="alert">{error.userMessage}</p>}
    </form>
  );
}
```

- `join()` never throws; it resolves with the final state.
- `error.userMessage` is written for people, for example "Please use a permanent email address, not a disposable one."
- `useInvitehook` is also exported as `useInviteHook`.

### The verify page

```tsx
"use client";
import { useConfirmation } from "invitehook/react";

export default function Verify() {
  const { status, entry } = useConfirmation({ publishableKey: process.env.NEXT_PUBLIC_INVITEHOOK_PUBLISHABLE_KEY! });

  if (status === "confirmed") {
    return (
      <>
        <h1>{entry.rank ? `You're #${entry.rank} in line` : "You're in"}</h1>
        {entry.share_url && <p>Move up by sharing your link: {entry.share_url}</p>}
      </>
    );
  }
  if (status === "expired") return <p>This link has expired. Join again to get a fresh one.</p>;
  if (status === "error") return <p>Something went wrong. Please try again.</p>;
  return <p>Confirming…</p>;
}
```

## Vue composables: `invitehook/vue`

The same two as the React hooks, returning refs. SSR-safe in Nuxt:

```vue
<script setup lang="ts">
import { ref } from "vue";
import { useInvitehook } from "invitehook/vue";

const email = ref("");
const { join, status, result, error, submitting } = useInvitehook({
  publishableKey: useRuntimeConfig().public.invitehookPublishableKey,
});
</script>

<template>
  <p v-if="status === 'success'">
    {{ result?.status === "PENDING_VERIFY" ? "Check your inbox to confirm." : "You're on the list." }}
  </p>
  <form v-else @submit.prevent="join(email)">
    <input v-model="email" type="email" required />
    <button :disabled="submitting">Join the waitlist</button>
    <p v-if="error" role="alert">{{ error.userMessage }}</p>
  </form>
</template>
```

`useConfirmation()` gives you `status`, `entry` (with `rank`, `ref_code` and `share_url`, each possibly null) and `error` for your verify page.

## Server client: `invitehook/server`

Uses the secret key, so it runs only on your server.

```ts
import { Invitehook } from "invitehook/server";

const invitehook = new Invitehook(); // reads INVITEHOOK_SECRET_KEY
```

```ts
const invitehook = new Invitehook({ secretKey: env.INVITEHOOK_SECRET_KEY }); // Cloudflare Workers, or any explicit key
```

Create it once, at module level, and reuse it.

### Protect routes: `guard()`

The login gate for middleware. Once your auth provider has told you who the person is, `guard()` says whether they may use your app and, if not, where to send them:

```ts
const gate = await invitehook.guard(email, {
  waitlistUrl: "/waitlist",       // not on the list
  waitingUrl: "/waitlist/status", // on the list, not let in yet (defaults to waitlistUrl)
  rejectedUrl: "/sorry",          // rejected (defaults to waitingUrl)
});
if (!gate.allowed) return redirect(gate.redirectTo ?? "/waitlist");
```

- **Pass only an email your auth provider has verified.** Never take it from a request body or a query string, and never return the result to someone who isn't signed in: that would let anyone look up who is on your list.
- **Gate on the server.** Anyone can skip a check that runs in the browser.
- **Caching.** `guard()` remembers an `ACCEPTED` answer for 60 seconds (`cacheTtlMs`), so calling it on every request costs one API call a minute per person. People still waiting are checked every time, so they get in as soon as you accept them. Rejecting or deleting an entry through the same client clears its cached answer; for changes made in the console, call `invitehook.forgetAccess(email)` or set `cacheTtlMs: 0`. The cache lives in one process: on serverless, each instance keeps its own.
- **If invitehook is unreachable**, `guard()` throws. Decide whether your app lets people in or keeps them out while it's down, and keep the wait short:

  ```ts
  const invitehook = new Invitehook({ maxRetries: 0, timeoutMs: 1500 });

  let gate;
  try {
    gate = await invitehook.guard(email, { waitlistUrl: "/waitlist" });
  } catch (err) {
    if (isInvitehookError(err) && err.retryable) return next(); // let them in; redirect instead to keep them out
    throw err;
  }
  ```

### Check one person: `access()`

The raw check that `guard()` uses, without caching or redirects:

```ts
const result = await invitehook.access("ada@example.com");
// { status: "ACCEPTED", allowed: true }
// { status: "VERIFIED", rank: 12, allowed: false }
// { status: "PENDING_VERIFY" | "REJECTED" | "UNLISTED", allowed: false }

// A bypass code typed at login lets them in on the spot:
await invitehook.access("vip@example.com", { ref_code: "FOUNDERS" });
```

`access()` never sends email and isn't rate limited. The same rules apply as for `guard()`: verified emails only, and never expose the answer to someone who isn't signed in.

### Entries

```ts
await invitehook.entries.accept({ email: "ada@example.com" }); // or by id
await invitehook.entries.reject("ent_…");
await invitehook.entries.delete({ email: "ada@example.com" }); // GDPR erasure
await invitehook.entries.get("ent_…");                         // everything held about them
await invitehook.entries.findByEmail("ada@example.com");       // Entry | null

const page = await invitehook.entries.list({ status: "VERIFIED", limit: 50 });

// Every page, one entry at a time:
for await (const entry of invitehook.entries.all({ status: "VERIFIED" })) {
  console.log(entry.email, entry.rank);
}

// Stream the whole list as it's read, in constant memory:
for await (const entry of invitehook.entries.export()) {
  csv.write(`${entry.email},${entry.status}\n`);
}
```

### Codes and partners

```ts
const vip = await invitehook.codes.create({ is_referral: false, is_bypass: true, max_uses: 50 });
await invitehook.codes.update(vip.id, { expires_at: "2027-01-31T00:00:00Z" });
await invitehook.codes.deactivate(vip.id);

const partner = await invitehook.partners.create({ email: "creator@example.com", name: "Creator" });
await invitehook.codes.create({ is_referral: true, is_bypass: false, partner_id: partner.id });
const report = await invitehook.partners.report(partner.id); // safe to share: no addresses
```

### Settings, email and webhook deliveries

Everything here is also in the console.

```ts
await invitehook.settings.update({ require_email_verification: true, verify_url: "https://example.com/verify" });
await invitehook.settings.update({ access_mode: "open" }); // launch day: lets everyone in, permanently

await invitehook.email.set({ provider: "resend", api_key: "re_…", from: "Acme <hi@acme.com>" });
await invitehook.email.installTemplates();
await invitehook.email.test({ to: "me@acme.com", kind: "verify" });

await invitehook.webhooks.test(); // sends a webhook.test event
for await (const d of invitehook.webhooks.allDeliveries()) console.log(d.event_type, d.status);
```

### Launch day

```ts
// Let the first 500 confirmed people in, then open registration for everyone.
const first: string[] = [];
for await (const entry of invitehook.entries.all({ status: "VERIFIED" })) {
  first.push(entry.id);
  if (first.length === 500) break;
}
for (const id of first) await invitehook.entries.accept(id);
await invitehook.settings.update({ access_mode: "open" }); // permanent
```

Collect the ids first: accepting while you page through the same filtered list can skip entries. Run it as a one-off script (`node launch.mjs` with `INVITEHOOK_SECRET_KEY` set), or use the console.

### Server-side join and confirm

`invitehook.join(...)` and `invitehook.confirm(token)` work with the secret key too, for imports and signup hooks. Calls made with the secret key aren't rate limited, so if you put `join` behind your own endpoint, add your own bot protection.

## Webhooks

invitehook posts these events to your webhook URL:

| `event_type` | When |
| --- | --- |
| `entry.verified` | Someone confirmed their address, or joined while verification is off |
| `entry.accepted` | Someone was let in: by you, a bypass code, `access()`, or open registration |
| `entry.rejected` | You rejected someone |
| `email.failed` | Your email provider started refusing sends |
| `webhook.test` | You sent a test |

```json
{
  "event_id": "evt_…",
  "event_type": "entry.accepted",
  "occurred_at": "2027-01-15T09:30:00Z",
  "project_id": "prj_…",
  "data": { "entry_id": "ent_…", "email": "ada@example.com", "status": "ACCEPTED", "rank": null }
}
```

How delivery works:

- Each request carries `Authorization: Bearer <your webhook secret>`. It's a shared secret, not a signature, so you don't need the raw body. The SDK compares it in constant time.
- Delivery is at least once. A failed delivery (not 2xx within 10 seconds) is retried after 5, 10, 20 and 40 seconds with the same `event_id`, also sent as the `x-invitehook-event-id` header. Make your handlers safe to run twice, and deduplicate on `event_id`.
- The console lists every delivery under **Settings → Webhooks**.

### `webhookHandler`: any Fetch runtime

```ts
import { webhookHandler } from "invitehook/server";

export const POST = webhookHandler({
  secret: process.env.INVITEHOOK_WEBHOOK_SECRET, // or [old, new] while rotating
  on: {
    "entry.verified": (e) => analytics.track("waitlist_confirmed", { rank: e.data.rank }),
    "entry.accepted": (e) => createAccount(e.data.email),
    "email.failed": (e) => pageOnCall(`Email provider ${e.data.provider} is failing`),
  },
  // Skip repeats; mark an event handled only after your code succeeds.
  isDuplicate: (id) => db.handledEvents.has(id),
  markHandled: (id) => db.handledEvents.add(id),
});
```

`onEvent(event)` runs for every event, and `onError(err, event)` replaces the default `console.error`. The handler answers:

- `401` to a wrong secret, `400` to a body that isn't an invitehook event.
- `500` when your code throws, so invitehook retries; also `500` when no secret is configured.
- `200` otherwise, including for a duplicate.

Without a `secret` option it reads `INVITEHOOK_WEBHOOK_SECRET` from `process.env` or `Deno.env`. On Cloudflare Workers and in Vite-based frameworks (Astro, SvelteKit), pass `secret` explicitly.

### `verifyWebhook`: Express, Fastify, Node's `http`

```ts
import express from "express";
import { verifyWebhook, isInvitehookError } from "invitehook/server";

const app = express();

app.post("/hooks/invitehook", express.json(), async (req, res) => {
  try {
    const event = await verifyWebhook({ headers: req.headers, body: req.body }, process.env.INVITEHOOK_WEBHOOK_SECRET);
    if (event.event_type === "entry.accepted") await createAccount(event.data.email);
    res.sendStatus(200);
  } catch (err) {
    res.sendStatus(isInvitehookError(err) && err.status ? err.status : 500);
  }
});
```

`verifyWebhook(request, secret)` also takes a Fetch `Request`.

## Errors

Every failure is an `InvitehookError`:

```ts
import { isInvitehookError } from "invitehook";

try {
  await invitehook.join(email);
} catch (err) {
  if (!isInvitehookError(err)) throw err;
  err.code;        // stable: branch on this
  err.status;      // HTTP status; 0 when no answer arrived or the SDK refused before sending
  err.userMessage; // safe to show the person filling in the form
  err.requestId;   // quote it to support
  err.retryable;   // trying again later may work
}
```

| `code` | Status | Meaning |
| --- | --- | --- |
| `invalid_request` | 400, or 0 | The request failed validation, usually a malformed email. With status 0 the SDK refused it before sending. |
| `unauthorized` | 401 | Missing, unknown or revoked key |
| `forbidden` | 403 | A `pk_` key on a route that needs the `sk_` key |
| `not_found` | 404 | No such id in this project |
| `conflict` | 409 | The code has no uses left, the entry is pinned to another code, or the value is already taken |
| `gone` | 410 | The confirmation link has expired |
| `invalid_code` | 422 | Unknown, inactive or expired code |
| `disposable_email` | 422 | Disposable email domains are refused |
| `invalid_status` / `invalid_body` | 422 | A rule refused a well-formed request |
| `rate_limited` | 429 | 10 public requests per 10 minutes per IP or address |
| `misconfigured` | 503 | The project lacks a setting, such as `verify_url` |
| `internal` | 5xx | Something broke on invitehook's side |
| `network_error` / `timeout` | 0 | No answer arrived |
| `invalid_key` | 0 | The SDK refused a missing, malformed or misplaced key |
| `invalid_signature` / `invalid_payload` | 401 / 400 | A webhook failed its check |
| `unknown` | any | An answer the SDK didn't recognise |

`retryable` is true for network errors, timeouts, `rate_limited` and 5xx other than `misconfigured`.

## Configuration

| Option | Default | |
| --- | --- | --- |
| `publishableKey` / `secretKey` | `INVITEHOOK_PUBLISHABLE_KEY` / `INVITEHOOK_SECRET_KEY` | The env fallback works only in Node, Bun and Deno |
| `baseUrl` | `INVITEHOOK_BASE_URL` or `https://api.invitehook.com` | Staging is `https://api.invitehook.dev` |
| `timeoutMs` | `10000` | Per attempt. `0` turns it off |
| `maxRetries` (server) | `2` | See below |
| `fetch` | global `fetch` | Pass your own for tests, proxies or tracing |
| `dangerouslyAllowBrowser` (server) | `false` | Lets the server client run where it looks like a browser, such as jsdom tests |

All methods also take `{ signal, timeoutMs }` as their last argument.

Retries:

- The server client retries network errors, timeouts and 5xx answers (not 429 or `misconfigured`), with backoff and jitter. With the defaults, a call can take up to about 31 seconds.
- Only calls that are safe to repeat are retried: reads, accept, reject, delete, updates, settings and `confirm`. `join`, creates, email tests, template installs and webhook tests are never retried.
- The browser client never retries, so it can't use up your visitors' rate limit.

| Environment variable | Used by |
| --- | --- |
| `INVITEHOOK_SECRET_KEY` | `new Invitehook()` |
| `INVITEHOOK_PUBLISHABLE_KEY` | `createInvitehook()` on a server |
| `INVITEHOOK_WEBHOOK_SECRET` | `webhookHandler()`, `verifyWebhook()` |
| `INVITEHOOK_BASE_URL` | Both clients |

## Production checklist

- The secret key is only in server env vars, never under a `NEXT_PUBLIC_`, `PUBLIC_`, `VITE_` or `NUXT_PUBLIC_` name.
- `guard()` and `access()` get emails from your auth provider's session, never from the request.
- Middleware uses a short timeout and a decision for when invitehook is down (see [guard()](#protect-routes-guard)).
- Webhook handlers are safe to run twice and deduplicate on `event_id`.
- The public rate limit is 10 joins per 10 minutes per IP. On launch day, many visitors behind one office or campus network share that limit.
- A Content Security Policy needs `connect-src https://api.invitehook.com`. The components add their own `<style>` element, which a `style-src` without `'unsafe-inline'` blocks; use the hooks or the browser client with your own markup there.
- The browser client keeps the referral code in `localStorage` for 30 days. Mention it in your privacy notice, or pass `rememberRef: false`.
- The components' built-in text is in English. Override it with the attributes above.

## Testing

The `fetch` option is the seam: give the client a fake one.

```ts
import { Invitehook } from "invitehook/server";

const invitehook = new Invitehook({
  secretKey: "sk_test",
  fetch: async () => Response.json({ status: "ACCEPTED" }),
});
const gate = await invitehook.guard("ada@example.com"); // { status: "ACCEPTED", allowed: true, redirectTo: null }
```

The server client refuses to run where it looks like a browser, which includes jsdom and happy-dom test environments. Run server tests in the Node environment, or pass `dangerouslyAllowBrowser: true` in tests only.

For webhooks, call your handler with a `Request` that carries `Authorization: Bearer <secret>` and a JSON body like the [example above](#webhooks).

## Framework guides

The login gate and the webhook route for each framework. Each creates the client once, at module level, so the `guard()` cache works.

### Astro

```ts
// src/middleware.ts
import { defineMiddleware } from "astro:middleware";
import { Invitehook } from "invitehook/server";

// On Cloudflare, read the key with: import { env } from "cloudflare:workers"
const invitehook = new Invitehook({ secretKey: import.meta.env.INVITEHOOK_SECRET_KEY });

export const onRequest = defineMiddleware(async (context, next) => {
  if (!context.url.pathname.startsWith("/app")) return next();
  const email = context.locals.user?.email; // set by your auth middleware
  if (!email) return context.redirect("/sign-in");
  const gate = await invitehook.guard(email, { waitlistUrl: "/waitlist" });
  return gate.allowed ? next() : context.redirect(gate.redirectTo ?? "/waitlist");
});
```

```ts
// src/pages/api/invitehook.ts
import type { APIRoute } from "astro";
import { webhookHandler } from "invitehook/server";

export const prerender = false;

const handle = webhookHandler({
  secret: import.meta.env.INVITEHOOK_WEBHOOK_SECRET,
  on: { "entry.accepted": (e) => console.log("let in", e.data.email) },
});
export const POST: APIRoute = ({ request }) => handle(request);
```

### Nuxt

```ts
// server/middleware/waitlist.ts
import { Invitehook } from "invitehook/server";

let invitehook: Invitehook | undefined;

export default defineEventHandler(async (event) => {
  if (!event.path.startsWith("/app")) return;
  const email = event.context.user?.email; // set by your auth
  if (!email) return sendRedirect(event, "/sign-in");
  invitehook ??= new Invitehook({ secretKey: useRuntimeConfig(event).invitehookSecretKey });
  const gate = await invitehook.guard(email, { waitlistUrl: "/waitlist" });
  if (!gate.allowed) return sendRedirect(event, gate.redirectTo ?? "/waitlist");
});
```

```ts
// server/api/invitehook.post.ts
import { webhookHandler } from "invitehook/server";

let handle: ((request: Request) => Promise<Response>) | undefined;

export default defineEventHandler((event) => {
  handle ??= webhookHandler({
    secret: useRuntimeConfig(event).invitehookWebhookSecret,
    on: { "entry.accepted": (e) => console.log("let in", e.data.email) },
  });
  return handle(toWebRequest(event));
});
```

In `nuxt.config.ts`, declare `runtimeConfig: { invitehookSecretKey: "", invitehookWebhookSecret: "", public: { invitehookPublishableKey: "" } }`. Nuxt fills them from `NUXT_INVITEHOOK_SECRET_KEY`, `NUXT_INVITEHOOK_WEBHOOK_SECRET` and `NUXT_PUBLIC_INVITEHOOK_PUBLISHABLE_KEY`.

### SvelteKit

```ts
// src/hooks.server.ts
import { redirect, type Handle } from "@sveltejs/kit";
import { Invitehook } from "invitehook/server";
import { INVITEHOOK_SECRET_KEY } from "$env/static/private";

const invitehook = new Invitehook({ secretKey: INVITEHOOK_SECRET_KEY });

export const handle: Handle = async ({ event, resolve }) => {
  if (event.url.pathname.startsWith("/app")) {
    const email = event.locals.user?.email; // set by your auth
    if (!email) redirect(303, "/sign-in");
    const gate = await invitehook.guard(email, { waitlistUrl: "/waitlist" });
    if (!gate.allowed) redirect(303, gate.redirectTo ?? "/waitlist");
  }
  return resolve(event);
};
```

```ts
// src/routes/api/invitehook/+server.ts
import type { RequestHandler } from "./$types";
import { webhookHandler } from "invitehook/server";
import { INVITEHOOK_WEBHOOK_SECRET } from "$env/static/private";

const handle = webhookHandler({
  secret: INVITEHOOK_WEBHOOK_SECRET,
  on: { "entry.accepted": (e) => console.log("let in", e.data.email) },
});
export const POST: RequestHandler = ({ request }) => handle(request);
```

### Next.js server action

To check right after sign-in instead of in `proxy.ts`:

```ts
"use server";
import { redirect } from "next/navigation";
import { Invitehook } from "invitehook/server";

const invitehook = new Invitehook();

export async function afterSignIn() {
  const email = await getSignedInEmail(); // from your auth provider's session, never a parameter
  if (!email) redirect("/sign-in");
  const gate = await invitehook.guard(email, { waitlistUrl: "/waitlist" });
  redirect(gate.allowed ? "/app" : gate.redirectTo ?? "/waitlist");
}
```

### Express

```ts
import express from "express";
import { Invitehook } from "invitehook/server";

const app = express();
const invitehook = new Invitehook();

app.use("/app", async (req, res, next) => {
  const email = req.user?.email; // set by your auth middleware
  if (!email) return res.redirect("/sign-in");
  try {
    const gate = await invitehook.guard(email, { waitlistUrl: "/waitlist" });
    if (gate.allowed) return next();
    res.redirect(gate.redirectTo ?? "/waitlist");
  } catch (err) {
    next(err);
  }
});
```

### Cloudflare Workers and Hono

```ts
import { Hono } from "hono";
import { Invitehook, webhookHandler } from "invitehook/server";

type Env = { INVITEHOOK_SECRET_KEY: string; INVITEHOOK_WEBHOOK_SECRET: string };
const app = new Hono<{ Bindings: Env; Variables: { email?: string } }>();

app.use("/app/*", async (c, next) => {
  const email = c.get("email"); // set by your auth middleware
  if (!email) return c.redirect("/sign-in");
  const gate = await new Invitehook({ secretKey: c.env.INVITEHOOK_SECRET_KEY }).guard(email, { waitlistUrl: "/waitlist" });
  return gate.allowed ? next() : c.redirect(gate.redirectTo ?? "/waitlist");
});

app.post("/hooks/invitehook", (c) =>
  webhookHandler({ secret: c.env.INVITEHOOK_WEBHOOK_SECRET, on: { "entry.accepted": (e) => console.log(e.data.email) } })(c.req.raw),
);
```

Here the client is created per request because the key comes from the request's `env`; to keep the `guard()` cache, create it once with `import { env } from "cloudflare:workers"`.

### Plain HTML with your own form

```html
<form id="waitlist">
  <input name="email" type="email" required />
  <button>Join</button>
  <p id="msg"></p>
</form>
<script type="module">
  import { createInvitehook } from "https://esm.sh/invitehook@0.1.0";
  const invitehook = createInvitehook({ publishableKey: "pk_…" });
  waitlist.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const { status } = await invitehook.join(new FormData(waitlist).get("email"));
      msg.textContent = status === "PENDING_VERIFY" ? "Check your inbox to confirm." : "You're on the list!";
    } catch (err) {
      msg.textContent = err.userMessage;
    }
  };
</script>
```

## AI coding assistants

This package ships instructions for coding agents:

- **`llms.txt`**, in the package root (`node_modules/invitehook/llms.txt`) and in this repo. It covers what invitehook does and doesn't do, the key rules, and the code for each stack.
- **An agent skill.** Install it with `npx skills add invitehook/js-sdk`. Claude Code, Cursor, Codex and other agents then know how to add a waitlist, a verify page, a login gate and webhooks to your app.

Or paste this into your assistant:

> Add a waitlist to this app with invitehook (npm package `invitehook`; read `node_modules/invitehook/llms.txt` first). Use `<invitehook-waitlist>` for the join form and `<invitehook-verify>` on /verify. Gate /app on the server with `invitehook.guard()`, using the email from the signed-in session, and handle `entry.accepted` webhooks. The publishable key goes to the browser and the secret key stays on the server, in env vars.

## TypeScript

Every model is exported by name: `Entry`, `PublicEntry`, `AccessResult`, `GuardResult`, `Code`, `Partner`, `Settings`, `WebhookEvent`, `EventOf<"entry.accepted">` and the rest. The raw `paths`, `components` and `operations` types from the OpenAPI document are exported too.

To use the components in TSX (React 19), declare them once:

```ts
// invitehook-elements.d.ts
import type { DetailedHTMLProps, HTMLAttributes } from "react";

type InvitehookElement = DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
  "publishable-key": string;
  [attribute: string]: unknown;
};

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "invitehook-waitlist": InvitehookElement;
      "invitehook-verify": InvitehookElement;
    }
  }
}
```

ESM only. On Node 20.19+ and 22.12+, `require("invitehook")` works too.

## Versioning

This is 0.x: a minor version may contain breaking changes, and each is listed in [CHANGELOG.md](./CHANGELOG.md). Pin the exact version until 1.0.

## Links

- [Docs](https://invitehook.com/docs): guides and the API reference
- [Console](https://app.invitehook.com)
- [Issues](https://github.com/invitehook/js-sdk/issues)

MIT licensed.
