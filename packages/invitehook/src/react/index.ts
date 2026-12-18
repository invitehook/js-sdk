"use client";
/**
 * React hooks for your waitlist pages. React 18 or 19; works in Next.js client components.
 *
 * ```tsx
 * const { join, status, error } = useInviteHook({ publishableKey: "pk_…" });
 * ```
 *
 * @module
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type InvitehookClient, type InvitehookOptions, type JoinInput, createInvitehook } from "../client.js";
import {
  type ConfirmState,
  IDLE_CONFIRM,
  IDLE_JOIN,
  type JoinState,
  runConfirm,
  runJoin,
} from "../flows.js";

export { type ConfirmState, type JoinState, runConfirm, runJoin } from "../flows.js";

/** Options for the hooks: client options, or a client you made yourself. */
export type HookOptions = InvitehookOptions | { client: InvitehookClient };

function useClient(options: HookOptions): InvitehookClient {
  const given = "client" in options ? options.client : undefined;
  const o = options as InvitehookOptions;
  // Rebuild only when something that changes the client changes, not on every render.
  return useMemo(
    () => given ?? createInvitehook(o),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [given, o.publishableKey, o.baseUrl, o.fetch, o.timeoutMs, o.rememberRef, o.shareUrl],
  );
}

export type UseInviteHookResult = JoinState & {
  /** Submits the join. Resolves with the final state; never throws, so `onSubmit` stays simple. */
  join: (input: JoinInput | string) => Promise<JoinState>;
  /** Back to idle, e.g. to show the form again. */
  reset: () => void;
  /** The referral code a join will carry (from `?ref=` or remembered), to show "Invited by a friend". */
  refCode: string | null;
  submitting: boolean;
  client: InvitehookClient;
};

/**
 * The join form's state in one hook.
 *
 * ```tsx
 * function Waitlist() {
 *   const { join, status, error, submitting } = useInviteHook({ publishableKey: "pk_…" });
 *   if (status === "success") return <p>You're on the list. Check your inbox.</p>;
 *   return (
 *     <form action={(data) => join(String(data.get("email")))}>
 *       <input name="email" type="email" required />
 *       <button disabled={submitting}>Join</button>
 *       {error && <p role="alert">{error.userMessage}</p>}
 *     </form>
 *   );
 * }
 * ```
 */
export function useInviteHook(options: HookOptions): UseInviteHookResult {
  const client = useClient(options);
  const [state, setState] = useState<JoinState>(IDLE_JOIN);
  const [refCode, setRefCode] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);

  // Read after mount: localStorage and location don't exist during server rendering.
  useEffect(() => setRefCode(client.refCode), [client]);
  useEffect(() => () => controller.current?.abort(), []);

  const join = useCallback(
    (input: JoinInput | string): Promise<JoinState> => {
      controller.current?.abort();
      const ac = new AbortController();
      controller.current = ac;
      return runJoin(client, input, (s) => !ac.signal.aborted && setState(s), { signal: ac.signal });
    },
    [client],
  );
  const reset = useCallback(() => {
    controller.current?.abort();
    setState(IDLE_JOIN);
  }, []);

  return { ...state, join, reset, refCode, submitting: state.status === "submitting", client };
}

export type UseConfirmationOptions = HookOptions & {
  /** The token; default `?token=` from the page URL. */
  token?: string | null;
  /** Confirm on mount. Default true; safe, since a link opened twice answers the same entry. */
  auto?: boolean;
};

export type UseConfirmationResult = ConfirmState & {
  /** Confirms (again). Resolves with the final state; never throws. */
  confirm: (token?: string | null) => Promise<ConfirmState>;
  client: InvitehookClient;
};

/**
 * Your verify page in one hook: spends the token on mount and gives you rank, referral code and
 * share link.
 *
 * ```tsx
 * const { status, entry } = useConfirmation({ publishableKey: "pk_…" });
 * if (status === "confirmed") return <p>You're #{entry.rank}. Share {entry.share_url}</p>;
 * if (status === "expired") return <p>This link has expired. Join again for a fresh one.</p>;
 * ```
 */
export function useConfirmation(options: UseConfirmationOptions): UseConfirmationResult {
  const client = useClient(options);
  const [state, setState] = useState<ConfirmState>(IDLE_CONFIRM);
  const started = useRef(false);
  const mounted = useRef(true);
  // Only the latest confirm() may write state: an earlier one that answers late is ignored.
  const latest = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const confirm = useCallback(
    (token?: string | null) => {
      const run = ++latest.current;
      return runConfirm(client, token ?? options.token, (s) => {
        if (mounted.current && run === latest.current) setState(s);
      });
    },
    [client, options.token],
  );

  useEffect(() => {
    // Once per mount, even under StrictMode's double effect.
    if (options.auto === false || started.current) return;
    started.current = true;
    void confirm();
  }, [confirm, options.auto]);

  return { ...state, confirm, client };
}

/** The same as `useInviteHook`, spelled like `createInvitehook` and `Invitehook`. */
export const useInvitehook: typeof useInviteHook = useInviteHook;
