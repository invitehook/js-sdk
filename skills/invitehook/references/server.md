# invitehook server API (`invitehook/server`)

```ts
import { Invitehook } from "invitehook/server";
const invitehook = new Invitehook(); // INVITEHOOK_SECRET_KEY; or new Invitehook({ secretKey })
```

| Call | Does |
| --- | --- |
| `access(email, { ref_code? })` | `{ status, rank?, allowed }`. Never sends email, not rate limited. A bypass code admits. |
| `guard(email, { waitlistUrl, waitingUrl, rejectedUrl, cacheTtlMs })` | `access` + `redirectTo`; caches ACCEPTED for 60 s; a reject or delete through the same client clears it, `forgetAccess(email)` clears it for changes made elsewhere. Pass only a session-verified email. |
| `join(input)`, `confirm(token)` | The public calls, from the server. |
| `entries.list({ status, email, q, code_id, partner_id, limit, cursor })` | One page. `entries.all(filters)` iterates every page. |
| `entries.get(id)`, `entries.findByEmail(email)` | Full entry (null when none). |
| `entries.accept(id \| { email })` | Lets them in: accepted email + `entry.accepted`. |
| `entries.reject(id \| { email })` | `entry.rejected`, no email. |
| `entries.delete(id \| { email })` | Hard delete (GDPR erasure). |
| `entries.export()` | Async iterator over every entry, streamed. |
| `codes.create({ is_referral, is_bypass, max_uses?, expires_at?, code?, partner_id? })` | Omit `code` for a generated one. |
| `codes.update(id, patch)`, `codes.deactivate(id)`, `codes.all()` | |
| `partners.create({ email, name? })`, `partners.report(id)`, `partners.allReferrals(id)` | Reports are safe to share (masked). |
| `settings.update({ verify_url, share_url, login_url, require_email_verification, webhook_url, webhook_secret, access_mode })` | `access_mode: "open"` is permanent. |
| `email.set({ provider: "plunk" \| "resend", api_key, from })`, `email.installTemplates()`, `email.test({ to, kind })` | |
| `webhooks.test()`, `webhooks.allDeliveries()` | |

Errors: `InvitehookError` with `code` (`unauthorized`, `forbidden`, `not_found`, `conflict`, `gone`, `invalid_code`, `disposable_email`, `rate_limited`, `misconfigured`, `invalid_request`, `network_error`, `timeout`, …), `status`, `requestId`, `userMessage`, `retryable`.
