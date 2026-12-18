/**
 * Drop-in Web Components for any site or framework: plain HTML, Astro, Vue/Nuxt, Svelte, React 19.
 *
 * ```html
 * <script type="module" src="https://esm.sh/invitehook/elements"></script>
 * <invitehook-waitlist publishable-key="pk_…"></invitehook-waitlist>
 * ```
 *
 * Importing this module registers `<invitehook-waitlist>` and `<invitehook-verify>` in a browser,
 * and does nothing on a server.
 *
 * @module
 */
import { defineInvitehookElements } from "./define.js";

export { type DefineOptions, defineInvitehookElements, type JoinedDetail } from "./define.js";
export { collectData, DEFAULT_SUCCESS, type FieldLike, ordinal, type SuccessCopy, successCopy } from "./model.js";

defineInvitehookElements();
