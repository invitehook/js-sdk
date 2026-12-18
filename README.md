# invitehook

The official JavaScript SDK for [invitehook](https://invitehook.com), a waitlist API for developers. Use it to put people on your list, gate logins, track referrals, and receive webhooks.

[![npm](https://img.shields.io/npm/v/invitehook)](https://www.npmjs.com/package/invitehook)
[![JSR](https://jsr.io/badges/@invitehook/js-sdk)](https://jsr.io/@invitehook/js-sdk)
[![license](https://img.shields.io/npm/l/invitehook)](./LICENSE)

```bash
npm i invitehook
```

- **No runtime dependencies, 3 KB gzipped in the browser.** It's built on `fetch` and runs in browsers, Node 20+, Bun, Deno and Cloudflare Workers.
- **Typed from the API itself.** Every request, response and webhook type is generated from invitehook's OpenAPI document.
- **One package, every stack:**
  - Ready-made components (`<invitehook-waitlist>`, `<invitehook-verify>`) for plain HTML, Astro, Nuxt and Vue, Svelte, and React.
  - React hooks and Vue composables when you'd rather build your own form.
  - A server client with a login guard for Next.js, Astro, Nuxt, SvelteKit and Express middleware.
- **Hard to misuse.**
  - A secret key refuses to load in a browser.
  - Webhook secrets are compared in constant time.
  - Errors carry a stable `code` and a message you can show your users.

## The two-line version

No build step and no framework needed. Paste this into any page:

```html
<script type="module" src="https://esm.sh/invitehook@0.1.0/elements"></script>
<invitehook-waitlist publishable-key="pk_…"></invitehook-waitlist>
```

Pin the version in a CDN URL, as here, so a new release never changes your page without you.

That gives you a working join form. It handles errors, success messages for each status, and referral links. Put `<invitehook-verify publishable-key="pk_…">` on your verify page and people see their place in line and a share link.

## Quick start

You need three snippets: the join form on your site, a check at login on your server, and a webhook receiver for status changes.

### 1. Put people on the list (your site)

```ts
import { createInvitehook } from "invitehook";

const invitehook = createInvitehook({ publishableKey: "pk_…" });

const { status } = await invitehook.join("ada@example.com");
// "VERIFIED": you're on the list
// "PENDING_VERIFY": check your inbox (email verification is on)
// "ACCEPTED": you're in (open registration)
```

If the visitor arrived through a referral link (`?ref=K7Q2MXRT`), `join()` credits the referrer automatically. The code is remembered for 30 days, even if they sign up on a different page. If the code has expired or run out of uses, the visitor still joins, just without the credit.

### 2. Gate your login (your server)

```ts
import { Invitehook } from "invitehook/server";

const invitehook = new Invitehook(); // reads INVITEHOOK_SECRET_KEY

const { allowed, status, rank } = await invitehook.access(user.email);
if (!allowed) return redirect(status === "UNLISTED" ? "/waitlist" : `/waiting?rank=${rank ?? ""}`);
```

### 3. React when people get in (your webhook)

```ts
// app/api/invitehook/route.ts (Next.js; the same handler works in Hono, Workers, Bun, Deno)
import { webhookHandler } from "invitehook/server";

export const POST = webhookHandler({
  // secret defaults to INVITEHOOK_WEBHOOK_SECRET
  on: {
    "entry.accepted": async (event) => {
      await sendWelcomeEmail(event.data.email);
    },
  },
});
```

That covers the basics. The rest of this page covers the details.

---

## Contents

- [Pick your stack](#pick-your-stack)
- [Install](#install)
- [Keys](#keys)
- [Your site: `invitehook`](#your-site-invitehook)
- [React: `invitehook/react`](#react-invitehookreact)
- [Your server: `invitehook/server`](#your-server-invitehookserver)
- [Webhooks](#webhooks)
- [Errors](#errors)
- [Configuration](#configuration)
- [Recipes](#recipes)
- [TypeScript](#typescript)

## Pick your stack

| Stack | Join form | Verify page | Login gate | Webhooks |
| --- | --- | --- | --- | --- |
| Plain HTML, any site | `<invitehook-waitlist>` | `<invitehook-verify>` | Your backend | Your backend |
| Next.js / React | `useInviteHook` or the element | `useConfirmation` or the element | [Middleware](#nextjs-middleware) | [Route handler](#3-react-when-people-get-in-your-webhook) |
| Astro | The element | The element | [Middleware](#astro) | [Endpoint](#astro) |
| Nuxt / Vue | The element or `invitehook/vue` | The element or `useConfirmation` | [Server middleware](#nuxt) | [Server route](#nuxt) |
| SvelteKit, Solid, others | The element | The element | [`hooks.server.ts`](#sveltekit) | [`+server.ts`](#sveltekit) |
| Express, Fastify, Node | — | — | [`guard()`](#express) | [`verifyWebhook`](#verifywebhook-express-fastify-nodes-http) |

## Install

```bash
npm i invitehook          # or: pnpm add invitehook / yarn add invitehook / bun add invitehook
deno add jsr:@invitehook/js-sdk   # then import from "@invitehook/js-sdk", "@invitehook/js-sdk/server", …
```

`invitehook` and `@invitehook/invitehook` are the same package. Install whichever name you prefer.

If you have no build step, import it from a CDN:

```html
<script type="module">
  import { createInvitehook } from "https://esm.sh/invitehook@0.1.0";
</script>
```

## Keys

Create a project in the [console](https://app.invitehook.com). It gives you two keys:

| Key | Looks like | Where it goes | What it can do |
| --- | --- | --- | --- |
| Publishable | `pk_…` | Your site's JavaScript | Join, confirm, and read one entry |
| Secret | `sk_…` | Your server only, as `INVITEHOOK_SECRET_KEY` | Everything in the project |

The SDK enforces this split:

- `createInvitehook` refuses an `sk_` key in a browser.
- `new Invitehook()` refuses to run in a browser.
- `new Invitehook()` also refuses a `pk_` key, and its error says which key to use instead.
- A missing key is reported on the first call, not at import, so `next build` and Docker builds work without runtime secrets.

## Your site: `invitehook`

```ts
import { createInvitehook } from "invitehook";

const invitehook = createInvitehook({
  publishableKey: "pk_…",
  shareUrl: "https://example.com/?ref={code}", // optional; defaults to your page's origin
});
```

### `join(email | input)`

```ts
await invitehook.join("ada@example.com");

await invitehook.join({
  email: "ada@example.com",
  ref_code: "LAUNCH50",              // omit: taken from ?ref= or remembered; null: send none
  data: { company: "Acme", use: "…" }, // what they typed in your form (up to 8 KB)
  meta: { utm_source: "hn" },          // what you attach (up to 8 KB)
  marketing_consent: true,             // only if they actively opted in
});
```

The answer is the same `{ status }` whether the address is new or already listed, so your form never reveals who is on your list.

### `confirm(token?)`: your verify page

Once email verification is on, the confirmation email links to your verify page with `?token=…`. On that page:

```ts
const entry = await invitehook.confirm(); // reads ?token= from the URL
entry.rank;      // 12: their place in the queue
entry.ref_code;  // "K7Q2MXRT": their own referral code
entry.share_url; // "https://example.com/?ref=K7Q2MXRT"
```

- It's safe to call on page load. Mail scanners often open links first, and a token spent twice still returns the same entry.
- A link older than 24 hours throws an `InvitehookError` with `code === "gone"`.

### `getEntry(id, { token? })`

Reads one entry's status, rank and referral code.

### Referral helpers

```ts
import { refFromUrl, tokenFromUrl, shareLink, rememberRef, storedRef, forgetRef } from "invitehook";

shareLink("https://example.com/?ref={code}", "K7Q2MXRT"); // https://example.com/?ref=K7Q2MXRT
shareLink("https://example.com/start", "K7Q2MXRT");       // https://example.com/start?ref=K7Q2MXRT
```

`createInvitehook()` calls `rememberRef()` for you. To turn that off, pass `rememberRef: false`.

## Components: `invitehook/elements`

There are two Web Components. They work wherever HTML works, so it's the same markup in every framework.

```html
<script type="module">
  import "invitehook/elements"; // or from https://esm.sh/invitehook@0.1.0/elements
</script>

<invitehook-waitlist publishable-key="pk_…"></invitehook-waitlist>

<!-- on your verify page (the link in the confirmation email) -->
<invitehook-verify publishable-key="pk_…" share-url="https://example.com/?ref={code}"></invitehook-verify>
```

### `<invitehook-waitlist>`

| Attribute | Default | |
| --- | --- | --- |
| `publishable-key` | required | Your `pk_…` key |
| `label`, `placeholder`, `button-label` | "Email", "you@example.com", "Join the waitlist" | The words on the form |
| `code-field` | off | Shows an "Invite code" field, prefilled from `?ref=` |
| `consent` | off | Text for a marketing-consent checkbox; sends `marketing_consent` |
| `success-url` | none | Redirect here after a successful join, instead of the success message |
| `pending-title`, `pending-text`, `verified-title`, `verified-text`, `accepted-title`, `accepted-text` | Sensible copy | The success message for each answer |
| `invited-text` | "You were invited by a friend." | Shown when the visitor came through a referral link |
| `base-url` | `https://api.invitehook.com` | |

Your own fields go in `slot="fields"`. Anything with a `name` is sent as the entry's `data`:

```html
<invitehook-waitlist publishable-key="pk_…" consent="Send me product updates">
  <input slot="fields" name="company" placeholder="Company">
</invitehook-waitlist>
```

### `<invitehook-verify>`

It confirms the address on page load (reading `?token=`) and shows the person's place in line, their share link, a Copy button, and a Share button on phones.

- **Expired link:** they see a "join again" link. Set where it goes with `join-url`.
- **Copy:** change the wording with `confirmed-title`, `confirmed-text`, `accepted-title`, `accepted-text` and `share-text`.
- **Manual start:** add `manual` and call `element.confirm()` yourself.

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

The components inherit your page's font and colours and follow dark mode. To restyle them, use CSS custom properties or `::part()`:

```css
invitehook-waitlist {
  --ih-accent: #4f46e5;     /* button background */
  --ih-accent-ink: #fff;    /* button text */
  --ih-radius: 999px;
  --ih-border: #d4d4d8;
  --ih-error: #dc2626;
}
invitehook-waitlist::part(button) { text-transform: uppercase; }
```

Parts:

- `<invitehook-waitlist>`: `form`, `label`, `input`, `button`, `consent`, `invited`, `error`, `success`, `success-title` and `success-text`.
- `<invitehook-verify>`: `status`, `rank`, `title`, `text`, `share`, `share-link`, `button` and `join-again`.

### In your framework

- **Astro.** Put the element in any `.astro` page and add `<script>import "invitehook/elements";</script>`. Astro bundles it.
- **Nuxt.**
  - Add a client plugin: `plugins/invitehook.client.ts` containing `import "invitehook/elements"`.
  - Tell Vue the tags are custom elements in `nuxt.config.ts`: `vue: { compilerOptions: { isCustomElement: (tag) => tag.startsWith("invitehook-") } }`.
- **Vue + Vite.** In `vite.config.ts`, pass the same `isCustomElement` to `vue({ template: { compilerOptions: … } })`, then `import "invitehook/elements"` in `main.ts`.
- **SvelteKit.** In `+page.svelte`, add `onMount(() => import("invitehook/elements"))` and use the tag.
- **React 19.** `import "invitehook/elements"` in a client component and use the tag, or use the hooks below for full control.

## React: `invitehook/react`

These hooks work with React 18 and 19 and are SSR-safe. They're marked `"use client"`, so you can use them directly in Next.js.

### The join form

```tsx
"use client";
import { useInviteHook } from "invitehook/react";

export function Waitlist() {
  const { join, status, error, submitting, refCode } = useInviteHook({
    publishableKey: process.env.NEXT_PUBLIC_INVITEHOOK_PUBLISHABLE_KEY!,
  });

  if (status === "success") return <p>You're on the list. Check your inbox to confirm.</p>;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        join(String(new FormData(e.currentTarget).get("email")));
      }}
    >
      {refCode && <p>A friend invited you 🎉</p>}
      <input name="email" type="email" required placeholder="you@company.com" />
      <button disabled={submitting}>{submitting ? "Joining…" : "Join the waitlist"}</button>
      {error && <p role="alert">{error.userMessage}</p>}
    </form>
  );
}
```

- `join()` never throws; it resolves with the final state.
- `error.userMessage` is written for people, for example "Please use a permanent email address, not a disposable one."
- `result.status` holds what the API answered: `PENDING_VERIFY`, `VERIFIED` or `ACCEPTED`.

### The verify page

```tsx
"use client";
import { useConfirmation } from "invitehook/react";

export default function Verify() {
  const { status, entry } = useConfirmation({ publishableKey: process.env.NEXT_PUBLIC_INVITEHOOK_PUBLISHABLE_KEY! });

  if (status === "confirmed") {
    return (
      <>
        <h1>You're #{entry.rank} in line</h1>
        <p>Move up by sharing your link: {entry.share_url}</p>
      </>
    );
  }
  if (status === "expired") return <p>This link has expired. Join again to get a fresh one.</p>;
  if (status === "error") return <p>Something went wrong. Please try again.</p>;
  return <p>Confirming…</p>;
}
```

### Other UI libraries

The hooks are thin wrappers around `runJoin` and `runConfirm`, two plain state machines with no React inside. Import them from `invitehook` to use them with Vue, Svelte, Solid or vanilla JS:

```ts
import { createInvitehook, runJoin } from "invitehook";

const invitehook = createInvitehook({ publishableKey: "pk_…" });
await runJoin(invitehook, email, (state) => render(state)); // idle → submitting → success | error
```

## Vue: `invitehook/vue`

These composables mirror the React hooks, return refs, and are SSR-safe in Nuxt:

```vue
<script setup lang="ts">
import { ref } from "vue";
import { useInviteHook } from "invitehook/vue";

const email = ref("");
const { join, status, error, submitting } = useInviteHook({
  publishableKey: useRuntimeConfig().public.invitehookPublishableKey,
});
</script>

<template>
  <p v-if="status === 'success'">You're on the list. Check your inbox to confirm.</p>
  <form v-else @submit.prevent="join(email)">
    <input v-model="email" type="email" required />
    <button :disabled="submitting">Join the waitlist</button>
    <p v-if="error" role="alert">{{ error.userMessage }}</p>
  </form>
</template>
```

`useConfirmation()` gives you `status`, `entry` (with `rank`, `ref_code` and `share_url`) and `error` for your verify page.

## Your server: `invitehook/server`

```ts
import { Invitehook } from "invitehook/server";

const invitehook = new Invitehook();                                // INVITEHOOK_SECRET_KEY
const invitehook = new Invitehook("sk_…");                          // or explicit
const invitehook = new Invitehook({ secretKey: env.INVITEHOOK_SECRET_KEY }); // Cloudflare Workers
```

### Access: the login gate

```ts
const result = await invitehook.access("ada@example.com");
// { status: "ACCEPTED", allowed: true }
// { status: "VERIFIED", rank: 12, allowed: false }
// { status: "PENDING_VERIFY" | "REJECTED" | "UNLISTED", allowed: false }

// A bypass code typed at login lets them in on the spot:
await invitehook.access("vip@example.com", { ref_code: "FOUNDERS" });
```

`access()` never sends email and is never rate limited, so it's fine to call it on every login.

### Guard: the login gate for middleware

invitehook doesn't sign anyone in. Your auth provider (Clerk, Auth.js, Lucia, Supabase…) does that. Once it has told you who the person is, `guard()` decides whether they may use your app and, if not, where to send them:

```ts
const gate = await invitehook.guard(user.email, {
  waitlistUrl: "/waitlist",        // not on the list
  waitingUrl: "/waitlist/status",  // on the list, not let in yet
});
if (!gate.allowed) redirect(gate.redirectTo!);
```

- It remembers an `ACCEPTED` answer for 60 seconds (`cacheTtlMs`), so running it on every request costs one API call a minute per person. People still waiting are checked every time, so they get in as soon as you accept them. Deleting an entry through the same client forgets it at once. For deletes made elsewhere, call `invitehook.forgetAccess(email)`, or set `cacheTtlMs: 0`.
- **Always gate on the server.** A check in the browser is decoration: anyone can skip it.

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

// Stream the whole list as it's read (NDJSON), with constant memory:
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

```ts
await invitehook.settings.update({ require_email_verification: true, verify_url: "https://example.com/verify" });
await invitehook.settings.update({ access_mode: "open" }); // launch day: permanent

await invitehook.email.set({ provider: "resend", api_key: "re_…", from: "Acme <hi@acme.com>" });
await invitehook.email.installTemplates();
await invitehook.email.test({ to: "me@acme.com", kind: "verify" });

await invitehook.webhooks.test(); // sends a webhook.test event
for await (const d of invitehook.webhooks.allDeliveries()) console.log(d.event_type, d.status);
```

### Server-side join and confirm

`invitehook.join(...)` and `invitehook.confirm(token)` work with the secret key too. Use them in server actions, imports or signup hooks. Calls made with the secret key are not rate limited.

## Webhooks

invitehook posts these events to your webhook URL, each with `Authorization: Bearer <your webhook secret>`:

| `event_type` | When |
| --- | --- |
| `entry.verified` | Someone confirmed their address, or joined while verification is off |
| `entry.accepted` | Someone was let in: by you, a bypass code, `access()`, or open registration |
| `entry.rejected` | You rejected someone |
| `email.failed` | Your email provider started refusing sends |
| `webhook.test` | You sent a test |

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
  // Delivery is at least once: skip repeats, and mark an event handled only after your code succeeds.
  isDuplicate: (id) => db.handledEvents.has(id),
  markHandled: (id) => db.handledEvents.add(id),
});
```

The handler answers:

- `401` to a wrong secret.
- `400` to a body that isn't an invitehook event.
- `500` when your code throws, so invitehook retries after 5, 10, 20 and 40 seconds.
- `200` otherwise.

### `verifyWebhook`: Express, Fastify, Node's `http`

```ts
import express from "express";
import { verifyWebhook, isInvitehookError } from "invitehook/server";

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

`verifyWebhook(request, secret)` also takes a Fetch `Request` directly.

## Errors

Every failure is an `InvitehookError`:

```ts
import { isInvitehookError } from "invitehook";

try {
  await invitehook.join(email);
} catch (err) {
  if (!isInvitehookError(err)) throw err;
  err.code;        // stable: branch on this
  err.status;      // HTTP status, 0 when no answer arrived
  err.userMessage; // safe to show the person filling in the form
  err.requestId;   // quote it to support
  err.retryable;   // true for network errors, timeouts, 429 and 5xx
}
```

| `code` | Status | Meaning |
| --- | --- | --- |
| `invalid_request` | 400 | The request failed validation, usually a malformed email. `message` lists the issues. |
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

## Configuration

| Option | Default | |
| --- | --- | --- |
| `publishableKey` / `secretKey` | `INVITEHOOK_PUBLISHABLE_KEY` / `INVITEHOOK_SECRET_KEY` | The env fallback works only outside the browser |
| `baseUrl` | `INVITEHOOK_BASE_URL` or `https://api.invitehook.com` | Staging is `https://api.invitehook.dev` |
| `timeoutMs` | `10000` | `0` turns the timeout off |
| `maxRetries` (server) | `2` | See below |
| `fetch` | global `fetch` | Pass your own for tests, proxies or tracing |

Retries:

- They apply only to calls that are safe to repeat (reads, accept, reject, access and updates), with backoff and jitter.
- Creates are never retried.
- The browser client never retries, so it can't burn through your visitors' rate limit.

Every method also takes `{ signal, timeoutMs }` as its last argument.

| Environment variable | Used by |
| --- | --- |
| `INVITEHOOK_SECRET_KEY` | `new Invitehook()` |
| `INVITEHOOK_PUBLISHABLE_KEY` | `createInvitehook()` on a server |
| `INVITEHOOK_WEBHOOK_SECRET` | `webhookHandler()`, `verifyWebhook()` |
| `INVITEHOOK_BASE_URL` | Both clients |

## Recipes

### Next.js middleware

```ts
// middleware.ts
import { NextResponse, type NextRequest } from "next/server";
import { Invitehook } from "invitehook/server";

const invitehook = new Invitehook(); // INVITEHOOK_SECRET_KEY

export async function middleware(request: NextRequest) {
  const email = await getUserEmail(request); // from your auth provider's session
  if (!email) return NextResponse.redirect(new URL("/sign-in", request.url));
  const gate = await invitehook.guard(email, { waitlistUrl: "/waitlist", waitingUrl: "/waitlist/status" });
  if (!gate.allowed) return NextResponse.redirect(new URL(gate.redirectTo ?? "/waitlist", request.url));
  return NextResponse.next();
}

export const config = { matcher: ["/app/:path*"] };
```

### Astro

```ts
// src/middleware.ts
import { defineMiddleware } from "astro:middleware";
import { Invitehook } from "invitehook/server";

export const onRequest = defineMiddleware(async (context, next) => {
  if (!context.url.pathname.startsWith("/app")) return next();
  const email = context.locals.user?.email; // set by your auth middleware
  if (!email) return context.redirect("/sign-in");
  // On Cloudflare, read the key from the Worker env: import { env } from "cloudflare:workers"
  const invitehook = new Invitehook({ secretKey: import.meta.env.INVITEHOOK_SECRET_KEY });
  const gate = await invitehook.guard(email, { waitlistUrl: "/waitlist" });
  return gate.allowed ? next() : context.redirect(gate.redirectTo ?? "/waitlist");
});
```

```ts
// src/pages/api/invitehook.ts: the webhook endpoint
import type { APIRoute } from "astro";
import { webhookHandler } from "invitehook/server";

const handle = webhookHandler({ on: { "entry.accepted": (e) => console.log("let in", e.data.email) } });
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
// server/api/invitehook.post.ts: the webhook route
import { webhookHandler } from "invitehook/server";

const handle = webhookHandler({ on: { "entry.accepted": (e) => console.log("let in", e.data.email) } });
export default defineEventHandler((event) => handle(toWebRequest(event)));
```

Put `invitehookSecretKey` (server only) and `public.invitehookPublishableKey` in `runtimeConfig`. Nuxt fills them from `NUXT_INVITEHOOK_SECRET_KEY` and `NUXT_PUBLIC_INVITEHOOK_PUBLISHABLE_KEY`.

### SvelteKit

```ts
// src/hooks.server.ts
import { redirect, type Handle } from "@sveltejs/kit";
import { Invitehook } from "invitehook/server";
import { INVITEHOOK_SECRET_KEY } from "$env/static/private";

const invitehook = new Invitehook({ secretKey: INVITEHOOK_SECRET_KEY });

export const handle: Handle = async ({ event, resolve }) => {
  if (event.url.pathname.startsWith("/app")) {
    const email = event.locals.user?.email;
    if (!email) redirect(303, "/sign-in");
    const gate = await invitehook.guard(email, { waitlistUrl: "/waitlist" });
    if (!gate.allowed) redirect(303, gate.redirectTo ?? "/waitlist");
  }
  return resolve(event);
};
```

```ts
// src/routes/api/invitehook/+server.ts
import { webhookHandler } from "invitehook/server";
export const POST = ({ request }) => webhookHandler({ on: {} })(request);
```

### Express

```ts
import { Invitehook } from "invitehook/server";

const invitehook = new Invitehook();

app.use("/app", async (req, res, next) => {
  const gate = await invitehook.guard(req.user.email, { waitlistUrl: "/waitlist" });
  gate.allowed ? next() : res.redirect(gate.redirectTo ?? "/waitlist");
});
```

### Next.js: login gate in a server action

```ts
"use server";
import { Invitehook } from "invitehook/server";
import { redirect } from "next/navigation";

const invitehook = new Invitehook();

export async function afterSignIn(email: string) {
  const { allowed, status, rank } = await invitehook.access(email);
  if (allowed) redirect("/app");
  redirect(status === "UNLISTED" ? "/waitlist" : `/waitlist/status?rank=${rank ?? ""}`);
}
```

### Cloudflare Workers / Hono

```ts
import { Hono } from "hono";
import { Invitehook, webhookHandler } from "invitehook/server";

const app = new Hono<{ Bindings: { INVITEHOOK_SECRET_KEY: string; INVITEHOOK_WEBHOOK_SECRET: string } }>();

app.post("/login", async (c) => {
  const { email } = await c.req.json();
  const { allowed } = await new Invitehook({ secretKey: c.env.INVITEHOOK_SECRET_KEY }).access(email);
  return c.json({ allowed });
});

app.post("/hooks/invitehook", (c) =>
  webhookHandler({ secret: c.env.INVITEHOOK_WEBHOOK_SECRET, on: { "entry.accepted": (e) => console.log(e.data.email) } })(c.req.raw),
);
```

### Plain HTML, no build step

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

### Launch day

```ts
// Let the first 500 confirmed people in, then open registration for everyone.
let n = 0;
for await (const entry of invitehook.entries.all({ status: "VERIFIED" })) {
  if (n++ >= 500) break;
  await invitehook.entries.accept(entry.id);
}
await invitehook.settings.update({ access_mode: "open" }); // permanent
```

## Using invitehook with an AI coding assistant

This package ships its own instructions for coding agents:

- **`llms.txt`.** It's in the package root (`node_modules/invitehook/llms.txt`) and in this repo. It covers what invitehook does and doesn't do, the key rules, and the code for each stack. Point your assistant at it.
- **An agent skill.** Install it with `npx skills add invitehook/js-sdk`. Claude Code, Cursor, Codex and other agents then know how to add a waitlist, a verify page, a login gate and webhooks to your app.

Or paste this into your assistant:

> Add a waitlist to this app with invitehook (npm package `invitehook`; read `node_modules/invitehook/llms.txt` first). Use `<invitehook-waitlist>` for the join form and `<invitehook-verify>` on /verify. Gate /app on the server with `invitehook.guard()`, and handle `entry.accepted` webhooks. The publishable key goes to the browser and the secret key stays on the server, in env vars.

## TypeScript

Every model is exported by name: `Entry`, `PublicEntry`, `AccessResult`, `Code`, `Partner`, `Settings`, `WebhookEvent`, `EventOf<"entry.accepted">` and the rest. The raw `paths`, `components` and `operations` types from the OpenAPI document are exported too.

## Links

- [Docs](https://invitehook.com/docs): guides and the API reference
- [Console](https://app.invitehook.com)
- [Issues](https://github.com/invitehook/js-sdk/issues)

MIT licensed.
