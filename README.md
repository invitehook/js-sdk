# invitehook

The official JavaScript SDK for [invitehook](https://invitehook.com), a hosted waitlist for your product.

People leave their email on your landing page, confirm it, and see their place in line. When you're ready, you let them into your app, a few at a time or everyone at once. invitehook stores the list, sends the emails through your own email provider, counts referrals, and tells your server who may sign in. This package is the code for the places that talk to it: your landing page, your app's login, and (optionally) a webhook.

[![npm](https://img.shields.io/npm/v/invitehook)](https://www.npmjs.com/package/invitehook)
[![JSR](https://jsr.io/badges/@invitehook/invitehook)](https://jsr.io/@invitehook/invitehook)
[![license](https://img.shields.io/npm/l/invitehook)](./LICENSE)

```bash
npm i invitehook
```

## How it works

1. **Someone joins** on your landing page. If email verification is on, they get a confirmation email.
2. **They click the link** and land on your verify page, which confirms the address and shows their place in line and a link to share. Each friend who joins through that link moves them up.
3. **You let them in**, with the Accept button in the [console](https://app.invitehook.com), from code, with a bypass code, or for everyone on launch day.
4. **They sign in to your app.** Your auth provider (Clerk, Auth.js, Supabase, Logto…) signs them in; your server asks invitehook whether they're let in yet, and sends them to the waitlist if not.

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

1. Create a project at [app.invitehook.com](https://app.invitehook.com) and copy its two keys from **Settings → API keys**.
2. The publishable key (`pk_…`) goes in your site's code; the secret key (`sk_…`) stays on your server as `INVITEHOOK_SECRET_KEY`, never in browser code. [Env names per framework →](https://invitehook.com/docs/sdk/#before-you-start)
3. To send confirmation emails, connect Plunk or Resend in **Settings → Email** and set **Verify URL** to your verify page.

## Quick start

### 1. The join form

Paste this into any page. No build step needed:

```html
<script type="module" src="https://esm.sh/invitehook/elements"></script>
<invitehook-waitlist publishable-key="pk_…"></invitehook-waitlist>
```

That's a working form, with error messages, a success message for each status, and referral links. Pin the version in a CDN URL, as here, so a new release never changes your page without you. With a bundler, `npm i invitehook` and `import "invitehook/elements"` instead; [Drop-in components](https://invitehook.com/docs/sdk/components/) shows how for each framework. To build your own form, use the [React hooks](https://invitehook.com/docs/sdk/react-vue/), the [Vue composables](https://invitehook.com/docs/sdk/react-vue/#vue-composables) or the [browser client](https://invitehook.com/docs/sdk/browser/).

### 2. The verify page

Only needed with email verification on. On the page you set as **Verify URL**:

```html
<script type="module" src="https://esm.sh/invitehook/elements"></script>
<invitehook-verify publishable-key="pk_…" share-url="https://example.com/?ref={code}" join-url="/"></invitehook-verify>
```

It confirms the address from the link's `?token=`, then shows "You're 12th in line" and the person's share link.

### 3. The login gate

On your server, after your auth provider has signed the person in. In Next.js:

```ts
// proxy.ts. Before Next.js 16: middleware.ts, with the function named middleware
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

Other frameworks: [Framework guides](https://invitehook.com/docs/sdk/frameworks/).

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

`invitehook` and `@invitehook/invitehook` on npm are the same package, and JSR has it as `@invitehook/invitehook` too. With Deno: `deno add jsr:@invitehook/invitehook`, then import from `@invitehook/invitehook`, `@invitehook/invitehook/server` and so on.

## Documentation

Full guide at **[invitehook.com/docs/sdk](https://invitehook.com/docs/sdk/)**:

- [Drop-in components](https://invitehook.com/docs/sdk/components/): attributes, events, styling, each framework
- [React and Vue](https://invitehook.com/docs/sdk/react-vue/): `useInvitehook` and `useConfirmation`
- [Browser client](https://invitehook.com/docs/sdk/browser/): `createInvitehook`, `join`, `confirm`, referral helpers
- [Server client](https://invitehook.com/docs/sdk/server/): `guard()`, `access()`, entries, codes, partners, settings
- [Auth providers](https://invitehook.com/docs/sdk/auth-providers/): Clerk, Auth.js, Supabase and Logto
- [Framework guides](https://invitehook.com/docs/sdk/frameworks/): Next.js, Astro, Nuxt, SvelteKit, Express, Workers
- [Webhooks](https://invitehook.com/docs/sdk/webhooks/), [Errors and configuration](https://invitehook.com/docs/sdk/errors/), [Production and testing](https://invitehook.com/docs/sdk/production/)
- [API reference](https://invitehook.com/docs/reference/)

## AI coding assistants

This package ships instructions for coding agents:

- **`llms.txt`**, in the package root (`node_modules/invitehook/llms.txt`) and in this repo. It covers what invitehook does and doesn't do, the key rules, and the code for each stack.
- **An agent skill.** Install it with `npx skills add invitehook/js-sdk`. Claude Code, Cursor, Codex and other agents then know how to add a waitlist, a verify page, a login gate and webhooks to your app.

Or paste this into your assistant:

> Add a waitlist to this app with invitehook (npm package `invitehook`; read `node_modules/invitehook/llms.txt` first). Use `<invitehook-waitlist>` for the join form and `<invitehook-verify>` on /verify. Gate /app on the server with `invitehook.guard()`, using the email from the signed-in session, and handle `entry.accepted` webhooks. The publishable key goes to the browser and the secret key stays on the server, in env vars.

## Versioning

This is 0.x: a minor version may contain breaking changes, and each is listed in its [release notes](https://github.com/invitehook/js-sdk/releases). Pin the exact version until 1.0.

## Links

- [Docs](https://invitehook.com/docs): guides and the API reference
- [Console](https://app.invitehook.com)
- [Issues](https://github.com/invitehook/js-sdk/issues)

MIT licensed.
