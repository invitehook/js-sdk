/**
 * Every refusal from the API, plus the SDK's own failures (network, timeout, a misused key),
 * as one error type with a stable, machine-readable `code`.
 */

/** Codes the API sends in its `{ error: { code, message } }` envelope. */
export type ApiErrorCode =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "gone"
  | "invalid_code"
  | "invalid_status"
  | "disposable_email"
  | "invalid_body"
  | "rate_limited"
  | "misconfigured"
  | "internal";

/** Codes the SDK adds: a 400 from the request validator, and failures before an answer arrived. */
export type ClientErrorCode =
  | "invalid_request"
  | "network_error"
  | "timeout"
  | "invalid_key"
  | "invalid_signature"
  | "invalid_payload"
  | "unknown";

export type InvitehookErrorCode = ApiErrorCode | ClientErrorCode;

export interface InvitehookErrorOptions {
  status?: number;
  requestId?: string | null;
  details?: unknown;
  cause?: unknown;
}

/** Sentences for the person filling in a form; `message` stays the API's own, for logs. */
const FRIENDLY: Partial<Record<InvitehookErrorCode, string>> = {
  invalid_request: "Please enter a valid email address.",
  disposable_email: "Please use a permanent email address, not a disposable one.",
  invalid_code: "That invite code doesn't work. Check it, or leave it empty.",
  conflict: "That invite code can't be used here.",
  gone: "This confirmation link has expired. Join again to get a fresh one.",
  rate_limited: "Too many attempts. Please wait a few minutes and try again.",
  network_error: "We couldn't reach the server. Check your connection and try again.",
  timeout: "The server took too long to answer. Please try again.",
};

export class InvitehookError extends Error {
  override readonly name: string = "InvitehookError";
  /** Stable and machine-readable: branch on this, never on `message`. */
  readonly code: InvitehookErrorCode;
  /** The HTTP status, or 0 when no answer arrived (network error, timeout) or no request was made. */
  readonly status: number;
  /** `x-invitehook-request-id` of the failed request: quote it when you contact support. */
  readonly requestId: string | null;
  /** The raw body for a validator 400, or anything else worth logging. */
  readonly details: unknown;

  constructor(code: InvitehookErrorCode, message: string, options: InvitehookErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.code = code;
    this.status = options.status ?? 0;
    this.requestId = options.requestId ?? null;
    this.details = options.details;
  }

  /** A sentence safe to show the person in front of the form. Falls back to a generic one. */
  get userMessage(): string {
    return FRIENDLY[this.code] ?? "Something went wrong. Please try again.";
  }

  /** True when trying the same call again later may succeed. */
  get retryable(): boolean {
    return (
      this.code === "network_error" ||
      this.code === "timeout" ||
      this.code === "rate_limited" ||
      (this.status >= 500 && this.code !== "misconfigured")
    );
  }

  override toString(): string {
    const id = this.requestId ? ` (request ${this.requestId})` : "";
    return `${this.name} [${this.code}${this.status ? ` ${this.status}` : ""}]: ${this.message}${id}`;
  }
}

/** Narrows an unknown catch value; works across bundles where `instanceof` would not. */
export function isInvitehookError(value: unknown): value is InvitehookError {
  return (
    value instanceof InvitehookError ||
    (typeof value === "object" &&
      value !== null &&
      (value as { name?: unknown }).name === "InvitehookError" &&
      typeof (value as { code?: unknown }).code === "string")
  );
}

const API_CODES: ReadonlySet<string> = new Set<ApiErrorCode>([
  "unauthorized",
  "forbidden",
  "not_found",
  "conflict",
  "gone",
  "invalid_code",
  "invalid_status",
  "disposable_email",
  "invalid_body",
  "rate_limited",
  "misconfigured",
  "internal",
]);

const BY_STATUS: Record<number, ApiErrorCode> = {
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  410: "gone",
  429: "rate_limited",
  // No 503 here: only the API's own envelope says misconfigured. A bare 503 from a proxy or
  // during maintenance stays "internal" and retryable.
};

/** Turns a non-2xx answer into an InvitehookError. */
export function errorFromResponse(
  status: number,
  body: unknown,
  requestId: string | null,
): InvitehookError {
  const envelope = (body as { error?: { code?: unknown; message?: unknown } } | null | undefined)
    ?.error;
  if (envelope && typeof envelope.code === "string") {
    const code = API_CODES.has(envelope.code) ? (envelope.code as ApiErrorCode) : "unknown";
    const message = typeof envelope.message === "string" ? envelope.message : envelope.code;
    return new InvitehookError(code, message, { status, requestId, details: body });
  }
  if (status === 400) {
    // The validator's own answer: { success: false, error: [...issues] } or plain text.
    return new InvitehookError("invalid_request", describeValidation(body), {
      status,
      requestId,
      details: body,
    });
  }
  const code = BY_STATUS[status] ?? (status >= 500 ? "internal" : "unknown");
  return new InvitehookError(code, `invitehook answered HTTP ${status}`, {
    status,
    requestId,
    details: body,
  });
}

function describeValidation(body: unknown): string {
  const issues = (body as { error?: unknown } | null | undefined)?.error;
  if (Array.isArray(issues) && issues.length > 0) {
    return issues
      .map((issue: { path?: unknown; message?: unknown }) => {
        const path = Array.isArray(issue.path) && issue.path.length ? `${issue.path.join(".")}: ` : "";
        return `${path}${typeof issue.message === "string" ? issue.message : "invalid"}`;
      })
      .join("; ");
  }
  if (typeof body === "string" && body) return body;
  return "The request failed validation.";
}
