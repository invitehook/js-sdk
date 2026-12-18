/**
 * invitehook for your site: join the waitlist, confirm an address, show rank and share links.
 *
 * ```ts
 * import { createInvitehook } from "invitehook";
 *
 * const invitehook = createInvitehook({ publishableKey: "pk_…" });
 * const { status } = await invitehook.join("ada@example.com");
 * ```
 *
 * Server code (`/v1/access`, entries, codes, webhooks) lives in `invitehook/server`;
 * React hooks in `invitehook/react`.
 *
 * @module
 */
export {
  type ConfirmedEntry,
  createInvitehook,
  type GetEntryOptions,
  type InvitehookClient,
  type InvitehookOptions,
  type JoinInput,
} from "./client.js";
export { type ClientOptions, DEFAULT_BASE_URL, type RequestOptions } from "./core.js";
export {
  type ApiErrorCode,
  type ClientErrorCode,
  InvitehookError,
  type InvitehookErrorCode,
  isInvitehookError,
} from "./errors.js";
export * from "./types.js";
export { type ConfirmState, IDLE_CONFIRM, IDLE_JOIN, type JoinState, runConfirm, runJoin } from "./flows.js";
export { forgetRef, refFromUrl, rememberRef, shareLink, storedRef, tokenFromUrl } from "./url.js";
export { VERSION } from "./version.js";
