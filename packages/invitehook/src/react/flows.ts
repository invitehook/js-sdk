/**
 * The join and confirm flows as plain state machines, so the React hooks stay thin and the logic
 * is testable without a renderer. Usable from any UI library (Vue, Svelte, Solid, vanilla).
 */
import type { ConfirmedEntry, InvitehookClient, JoinInput } from "../client.js";
import type { RequestOptions } from "../core.js";
import { InvitehookError, isInvitehookError } from "../errors.js";
import type { JoinResult } from "../types.js";

export type JoinState =
  | { status: "idle"; result: null; error: null }
  | { status: "submitting"; result: null; error: null }
  | { status: "success"; result: JoinResult; error: null }
  | { status: "error"; result: null; error: InvitehookError };

export type ConfirmState =
  | { status: "idle"; entry: null; error: null }
  | { status: "confirming"; entry: null; error: null }
  | { status: "confirmed"; entry: ConfirmedEntry; error: null }
  /** The link is older than 24 hours: ask them to join again for a fresh one. */
  | { status: "expired"; entry: null; error: InvitehookError }
  | { status: "error"; entry: null; error: InvitehookError };

export const IDLE_JOIN: JoinState = { status: "idle", result: null, error: null };
export const IDLE_CONFIRM: ConfirmState = { status: "idle", entry: null, error: null };

const asError = (err: unknown): InvitehookError =>
  isInvitehookError(err)
    ? err
    : new InvitehookError("unknown", err instanceof Error ? err.message : String(err), { cause: err });

const isAbort = (err: unknown): boolean =>
  typeof err === "object" && err !== null && (err as { name?: unknown }).name === "AbortError";

/** Runs one join, reporting each state. Resolves with the final state; never rejects. */
export async function runJoin(
  client: InvitehookClient,
  input: JoinInput | string,
  onState: (state: JoinState) => void,
  options?: RequestOptions,
): Promise<JoinState> {
  onState({ status: "submitting", result: null, error: null });
  let state: JoinState;
  try {
    state = { status: "success", result: await client.join(input, options), error: null };
  } catch (err) {
    if (isAbort(err)) return IDLE_JOIN;
    state = { status: "error", result: null, error: asError(err) };
  }
  onState(state);
  return state;
}

/** Runs one confirmation, reporting each state. Resolves with the final state; never rejects. */
export async function runConfirm(
  client: InvitehookClient,
  token: string | null | undefined,
  onState: (state: ConfirmState) => void,
  options?: RequestOptions,
): Promise<ConfirmState> {
  onState({ status: "confirming", entry: null, error: null });
  let state: ConfirmState;
  try {
    state = { status: "confirmed", entry: await client.confirm(token, options), error: null };
  } catch (err) {
    if (isAbort(err)) return IDLE_CONFIRM;
    const error = asError(err);
    state = error.code === "gone"
      ? { status: "expired", entry: null, error }
      : { status: "error", entry: null, error };
  }
  onState(state);
  return state;
}
