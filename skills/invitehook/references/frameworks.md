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
import { useInvitehook } from "invitehook/react";

export function Waitlist() {
  const { join, status, result, error, submitting } = useInvitehook({
    publishableKey: process.env.NEXT_PUBLIC_INVITEHOOK_PUBLISHABLE_KEY!,
  });
  if (status === "success") return <p>{result?.status === "PENDING_VERIFY" ? "Check your inbox to confirm." : "You're on the list."}</p>;
  return (
    <form onSubmit={(e) => { e.preventDefault(); join(String(new FormData(e.currentTarget).get("email"))); }}>
      <input name="email" type="email" required />
      <button disabled={submitting}>Join the waitlist</button>
      {error && <p role="alert">{error.userMessage}</p>}
    </form>
  );
}
```

Verify page: `useConfirmation({ publishableKey })` gives `status` (`confirming`, `confirmed`, `expired`, `error`) and `entry` (`rank`, `ref_code`, `share_url`, each null unless VERIFIED: guard the JSX).

Gate, in `proxy.ts` (`middleware.ts` and `export async function middleware` before Next.js 16):

```ts
import { NextResponse, type NextRequest } from "next/server";
import { Invitehook } from "invitehook/server";
const invitehook = new Invitehook();
export async function proxy(request: NextRequest) {
  const email = await getSignedInEmail(request); // the auth provider's verified session, never the request body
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

Gate in `src/middleware.ts` with `defineMiddleware` and `context.redirect(gate.redirectTo ?? "/waitlist")`, with the client created at module scope. Webhook in `src/pages/api/invitehook.ts`: `export const prerender = false;`, `const handle = webhookHandler({ secret: import.meta.env.INVITEHOOK_WEBHOOK_SECRET, on: { … } })`, `export const POST: APIRoute = ({ request }) => handle(request);`. On Cloudflare, read keys from `import { env } from "cloudflare:workers"` and pass `secretKey` explicitly.

## Nuxt

- `plugins/invitehook.client.ts`: `import "invitehook/elements"; export default defineNuxtPlugin(() => {});`
- `nuxt.config.ts`: `vue: { compilerOptions: { isCustomElement: (tag) => tag.startsWith("invitehook-") } }` and `runtimeConfig: { invitehookSecretKey: "", invitehookWebhookSecret: "", public: { invitehookPublishableKey: "" } }`. Nuxt fills them from `NUXT_INVITEHOOK_SECRET_KEY`, `NUXT_INVITEHOOK_WEBHOOK_SECRET` and `NUXT_PUBLIC_INVITEHOOK_PUBLISHABLE_KEY`; an undeclared key reads as undefined.
- Template: `<invitehook-waitlist :publishable-key="$config.public.invitehookPublishableKey" />`.
- Own markup: `useInvitehook` / `useConfirmation` from `invitehook/vue`.
- Gate: `server/middleware/waitlist.ts` with `new Invitehook({ secretKey: useRuntimeConfig(event).invitehookSecretKey })` and `sendRedirect(event, gate.redirectTo ?? "/waitlist")`, client created once (`invitehook ??= …`).
- Webhook: `server/api/invitehook.post.ts` → `defineEventHandler((event) => handle(toWebRequest(event)))`, with `secret: useRuntimeConfig(event).invitehookWebhookSecret`.

## Vue + Vite

`vue({ template: { compilerOptions: { isCustomElement: (tag) => tag.startsWith("invitehook-") } } })` in `vite.config.ts`, `import "invitehook/elements"` in `main.ts`.

## SvelteKit

`onMount(() => import("invitehook/elements"))` in the page, then the tag. Gate in `src/hooks.server.ts` with the client at module scope and `redirect(303, gate.redirectTo ?? "/waitlist")`. Webhook in `src/routes/api/invitehook/+server.ts`: `const handle = webhookHandler({ secret: INVITEHOOK_WEBHOOK_SECRET, on: { … } })` (from `$env/static/private`), `export const POST: RequestHandler = ({ request }) => handle(request);`.

## Express

```ts
import express from "express";
import { Invitehook, verifyWebhook, isInvitehookError } from "invitehook/server";
const app = express();
const invitehook = new Invitehook();
app.use("/app", async (req, res, next) => {
  const email = req.user?.email; // set by the auth middleware
  if (!email) return res.redirect("/sign-in");
  try {
    const gate = await invitehook.guard(email, { waitlistUrl: "/waitlist" });
    if (gate.allowed) return next();
    res.redirect(gate.redirectTo ?? "/waitlist");
  } catch (err) {
    next(err);
  }
});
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
