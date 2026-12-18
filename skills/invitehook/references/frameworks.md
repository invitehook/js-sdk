# invitehook by framework

Components register with `import "invitehook/elements"` (client side only; on the server it does nothing).

## Plain HTML

```html
<script type="module" src="https://esm.sh/invitehook@0.1.0/elements"></script>
<invitehook-waitlist publishable-key="pk_…"></invitehook-waitlist>
```

## Next.js (App Router)

Join form, as a client component:

```tsx
"use client";
import { useInviteHook } from "invitehook/react";

export function Waitlist() {
  const { join, status, error, submitting } = useInviteHook({
    publishableKey: process.env.NEXT_PUBLIC_INVITEHOOK_PUBLISHABLE_KEY!,
  });
  if (status === "success") return <p>You're on the list. Check your inbox to confirm.</p>;
  return (
    <form onSubmit={(e) => { e.preventDefault(); join(String(new FormData(e.currentTarget).get("email"))); }}>
      <input name="email" type="email" required />
      <button disabled={submitting}>Join the waitlist</button>
      {error && <p role="alert">{error.userMessage}</p>}
    </form>
  );
}
```

Verify page: `useConfirmation({ publishableKey })` gives `status` (`confirming`, `confirmed`, `expired`, `error`) and `entry` (`rank`, `ref_code`, `share_url`).

Gate, in `middleware.ts`:

```ts
import { NextResponse, type NextRequest } from "next/server";
import { Invitehook } from "invitehook/server";
const invitehook = new Invitehook();
export async function middleware(request: NextRequest) {
  const email = await getUserEmail(request); // the app's auth provider
  if (!email) return NextResponse.redirect(new URL("/sign-in", request.url));
  const gate = await invitehook.guard(email, { waitlistUrl: "/waitlist" });
  return gate.allowed ? NextResponse.next() : NextResponse.redirect(new URL(gate.redirectTo ?? "/waitlist", request.url));
}
export const config = { matcher: ["/app/:path*"] };
```

Webhook, in `app/api/invitehook/route.ts`:

```ts
import { webhookHandler } from "invitehook/server";
export const POST = webhookHandler({ on: { "entry.accepted": (e) => { /* create the account */ } } });
```

## Astro

```astro
<invitehook-waitlist publishable-key={import.meta.env.PUBLIC_INVITEHOOK_PUBLISHABLE_KEY}></invitehook-waitlist>
<script>import "invitehook/elements";</script>
```

Gate in `src/middleware.ts` with `defineMiddleware` and `context.redirect(gate.redirectTo)`. Webhook: `export const POST: APIRoute = ({ request }) => handle(request);`. On Cloudflare, read keys from `import { env } from "cloudflare:workers"` and pass `secretKey` explicitly.

## Nuxt

- `plugins/invitehook.client.ts`: `import "invitehook/elements"; export default defineNuxtPlugin(() => {});`
- `nuxt.config.ts`: `vue: { compilerOptions: { isCustomElement: (tag) => tag.startsWith("invitehook-") } }` and `runtimeConfig: { invitehookSecretKey: "", public: { invitehookPublishableKey: "" } }`.
- Template: `<invitehook-waitlist :publishable-key="$config.public.invitehookPublishableKey" />`.
- Own markup: `useInviteHook` / `useConfirmation` from `invitehook/vue`.
- Gate: `server/middleware/waitlist.ts` with `new Invitehook({ secretKey: useRuntimeConfig(event).invitehookSecretKey })` and `sendRedirect(event, gate.redirectTo)`.
- Webhook: `server/api/invitehook.post.ts` → `defineEventHandler((event) => handle(toWebRequest(event)))`.

## Vue + Vite

`vue({ template: { compilerOptions: { isCustomElement: (tag) => tag.startsWith("invitehook-") } } })` in `vite.config.ts`, `import "invitehook/elements"` in `main.ts`.

## SvelteKit

`onMount(() => import("invitehook/elements"))` in the page, then the tag. Gate in `src/hooks.server.ts` with `redirect(303, gate.redirectTo)`. Webhook in `src/routes/api/invitehook/+server.ts`: `export const POST = ({ request }) => handle(request);`.

## Express

```ts
import express from "express";
import { Invitehook, verifyWebhook } from "invitehook/server";
const invitehook = new Invitehook();
app.use("/app", async (req, res, next) => {
  const gate = await invitehook.guard(req.user.email, { waitlistUrl: "/waitlist" });
  gate.allowed ? next() : res.redirect(gate.redirectTo ?? "/waitlist");
});
app.post("/hooks/invitehook", express.json(), async (req, res) => {
  const event = await verifyWebhook({ headers: req.headers, body: req.body }, process.env.INVITEHOOK_WEBHOOK_SECRET);
  res.sendStatus(200);
});
```
