/**
 * invitehook for your server: the login gate (`access`), entries, codes, partners, settings,
 * email, and webhooks. Holds your secret key; never import it into browser code.
 *
 * ```ts
 * import { Invitehook } from "invitehook/server";
 *
 * const invitehook = new Invitehook(); // reads INVITEHOOK_SECRET_KEY
 * const { allowed, status, rank } = await invitehook.access(user.email);
 * ```
 *
 * @module
 */
export {
  type AccessOptions,
  type AccessResult,
  Codes,
  Email,
  Entries,
  type EntryRef,
  type GuardOptions,
  type GuardResult,
  Invitehook,
  Partners,
  type ServerOptions,
  SettingsResource,
  Webhooks,
} from "./client.js";
export {
  type HeadersLike,
  isAuthentic,
  type RawWebhook,
  verifyWebhook,
  webhookHandler,
  type WebhookHandlerOptions,
  type WebhookHandlers,
  type WebhookSecret,
} from "../webhooks.js";
export { type ClientOptions, DEFAULT_BASE_URL, type RequestOptions } from "../core.js";
export {
  type ApiErrorCode,
  type ClientErrorCode,
  InvitehookError,
  type InvitehookErrorCode,
  isInvitehookError,
} from "../errors.js";
export * from "../types.js";
export { VERSION } from "../version.js";
