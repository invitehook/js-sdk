/**
 * Vue 3 composables for your waitlist pages (Nuxt included): the same flows as the React hooks.
 *
 * ```vue
 * <script setup>
 * const { join, status, error, submitting } = useInviteHook({ publishableKey: "pk_…" });
 * </script>
 * ```
 *
 * For a ready-made form with no code at all, use `<invitehook-waitlist>` from `invitehook/elements`.
 *
 * @module
 */
import { getCurrentInstance, onBeforeUnmount, onMounted, type Ref, shallowRef } from "vue";
import { createInvitehook, type InvitehookClient, type InvitehookOptions, type JoinInput } from "../client.js";
import type { InvitehookError } from "../errors.js";
import { type ConfirmState, IDLE_CONFIRM, IDLE_JOIN, type JoinState, runConfirm, runJoin } from "../flows.js";
import type { JoinResult } from "../types.js";
import type { ConfirmedEntry } from "../client.js";

export type { ConfirmState, JoinState } from "../flows.js";

/** Options for the composables: client options, or a client you made yourself. */
export type ComposableOptions = InvitehookOptions | { client: InvitehookClient };

const clientOf = (options: ComposableOptions): InvitehookClient =>
  "client" in options ? options.client : createInvitehook(options);

/** Runs `fn` on unmount when called inside a component's setup; outside one, never. */
function onUnmount(fn: () => void): void {
  if (getCurrentInstance()) onBeforeUnmount(fn);
}

export interface UseInviteHookReturn {
  /** `idle`, `submitting`, `success` or `error`. */
  status: Ref<JoinState["status"]>;
  /** The API's answer after a successful join: `{ status: "PENDING_VERIFY" | "VERIFIED" | "ACCEPTED" }`. */
  result: Ref<JoinResult | null>;
  /** The failure; show `error.userMessage`. */
  error: Ref<InvitehookError | null>;
  submitting: Ref<boolean>;
  /** The referral code a join will carry, read after mount (null during server rendering). */
  refCode: Ref<string | null>;
  /** Submits the join. Resolves with the final state; never throws. */
  join: (input: JoinInput | string) => Promise<JoinState>;
  /** Back to idle, e.g. to show the form again. */
  reset: () => void;
  client: InvitehookClient;
}

/**
 * The join form's state as refs.
 *
 * ```vue
 * <script setup lang="ts">
 * import { ref } from "vue";
 * import { useInviteHook } from "invitehook/vue";
 * const email = ref("");
 * const { join, status, error, submitting } = useInviteHook({ publishableKey: "pk_…" });
 * </script>
 *
 * <template>
 *   <p v-if="status === 'success'">You're on the list. Check your inbox.</p>
 *   <form v-else @submit.prevent="join(email)">
 *     <input v-model="email" type="email" required />
 *     <button :disabled="submitting">Join</button>
 *     <p v-if="error" role="alert">{{ error.userMessage }}</p>
 *   </form>
 * </template>
 * ```
 */
export function useInviteHook(options: ComposableOptions): UseInviteHookReturn {
  const client = clientOf(options);
  const status = shallowRef<JoinState["status"]>(IDLE_JOIN.status);
  const result = shallowRef<JoinResult | null>(null);
  const error = shallowRef<InvitehookError | null>(null);
  const submitting = shallowRef(false);
  const refCode = shallowRef<string | null>(null);
  let controller: AbortController | null = null;

  const apply = (s: JoinState): void => {
    status.value = s.status;
    result.value = s.result;
    error.value = s.error;
    submitting.value = s.status === "submitting";
  };

  if (getCurrentInstance()) onMounted(() => (refCode.value = client.refCode));
  else refCode.value = client.refCode;
  onUnmount(() => controller?.abort());

  return {
    status,
    result,
    error,
    submitting,
    refCode,
    client,
    join(input) {
      controller?.abort();
      const ac = new AbortController();
      controller = ac;
      return runJoin(client, input, (s) => !ac.signal.aborted && apply(s), { signal: ac.signal });
    },
    reset() {
      controller?.abort();
      apply(IDLE_JOIN);
    },
  };
}

export type UseConfirmationOptions = ComposableOptions & {
  /** The token; default `?token=` from the page URL. */
  token?: string | null;
  /** Confirm on mount. Default true; safe, since a link opened twice answers the same entry. */
  auto?: boolean;
};

export interface UseConfirmationReturn {
  /** `idle`, `confirming`, `confirmed`, `expired` or `error`. */
  status: Ref<ConfirmState["status"]>;
  /** Rank, referral code and share link once confirmed. */
  entry: Ref<ConfirmedEntry | null>;
  error: Ref<InvitehookError | null>;
  /** Confirms (again). Resolves with the final state; never throws. */
  confirm: (token?: string | null) => Promise<ConfirmState>;
  client: InvitehookClient;
}

/** Your verify page as refs: spends the token on mount, then gives rank, code and share link. */
export function useConfirmation(options: UseConfirmationOptions): UseConfirmationReturn {
  const client = clientOf(options);
  const status = shallowRef<ConfirmState["status"]>(IDLE_CONFIRM.status);
  const entry = shallowRef<ConfirmedEntry | null>(null);
  const error = shallowRef<InvitehookError | null>(null);
  let alive = true;
  onUnmount(() => (alive = false));

  // Only the latest confirm() may write state: an earlier one that answers late is ignored.
  let latest = 0;
  const confirm = (token?: string | null): Promise<ConfirmState> => {
    const run = ++latest;
    return runConfirm(client, token ?? options.token, (s) => {
      // Rechecked before each write: a sync watcher on one ref can start a newer confirm().
      const current = (): boolean => alive && run === latest;
      if (!current()) return;
      status.value = s.status;
      if (!current()) return;
      entry.value = s.entry;
      if (!current()) return;
      error.value = s.error;
    });
  };

  // Only in the browser: on the server there is no ?token= and no point spending one.
  if (options.auto !== false && getCurrentInstance()) onMounted(() => void confirm());
  return { status, entry, error, confirm, client };
}

/** The same as `useInviteHook`, spelled like `createInvitehook` and `Invitehook`. */
export const useInvitehook: typeof useInviteHook = useInviteHook;
