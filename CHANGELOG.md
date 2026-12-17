# Changelog

## 0.1.0 (2026-12-17)

First release. The same code ships as `invitehook` and `@invitehook/invitehook` on npm, and as `@invitehook/js-sdk` on JSR.

- `invitehook`: `createInvitehook({ publishableKey })` with `join`, `confirm` and `getEntry`. `?ref=` is captured and remembered automatically. Also includes share-link and URL helpers.
- `invitehook/server`: `new Invitehook()` with:
  - `access` (the login gate);
  - `entries` (list, iterate across pages, find by email, accept, reject, delete, export as a stream);
  - `codes`, `partners`, `settings`, `email` and webhook deliveries;
  - `join` and `confirm` from your server.
- Webhooks: `webhookHandler` for Fetch runtimes, and `verifyWebhook` for Express and Node. The secret is compared in constant time, and you can pass several secrets while rotating.
- `invitehook/react`: `useInviteHook` (the join form) and `useConfirmation` (the verify page). Both are SSR-safe.
- `InvitehookError`, with a stable `code`, `status`, `requestId`, `userMessage` and `retryable`.
- Types are generated from invitehook's public OpenAPI document.
