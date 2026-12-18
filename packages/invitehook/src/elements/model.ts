/**
 * What the elements show, as plain functions: no DOM, so it is tested in Node and shared by any
 * UI that wants the same wording.
 */
import type { JoinStatus } from "../types.js";

/** The success copy for each join answer. Every line can be overridden by an attribute. */
export interface SuccessCopy {
  title: string;
  text: string;
}

export const DEFAULT_SUCCESS: Record<JoinStatus, SuccessCopy> = {
  PENDING_VERIFY: {
    title: "Almost there",
    text: "Check your inbox and confirm your address to hold your place.",
  },
  VERIFIED: {
    title: "You're on the list",
    text: "We'll email you when it's your turn.",
  },
  ACCEPTED: {
    title: "You're in",
    text: "Your access is ready.",
  },
};

/** The copy for a join answer, with the element's overrides applied. */
export function successCopy(
  status: JoinStatus,
  overrides: Partial<Record<JoinStatus, Partial<SuccessCopy>>> = {},
): SuccessCopy {
  return { ...DEFAULT_SUCCESS[status], ...stripEmpty(overrides[status] ?? {}) };
}

function stripEmpty<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v != null && v !== "")) as Partial<T>;
}

/** "1st", "2nd", "3rd", "4th", "11th", "21st": for "You're 12th in line". */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;
}

/** A form field as the elements see it: enough to collect without depending on the DOM types. */
export interface FieldLike {
  name: string;
  value: string;
  type?: string;
  checked?: boolean;
  disabled?: boolean;
}

/**
 * Turns your own extra fields (anything with a `name`, slotted into the form) into the join's
 * `data`: what the person typed, stored with the entry. Checkboxes become booleans; empty text
 * is left out.
 */
export function collectData(fields: readonly FieldLike[]): Record<string, string | boolean> | undefined {
  const data: Record<string, string | boolean> = {};
  for (const f of fields) {
    if (!f.name || f.disabled) continue;
    if (f.type === "checkbox") data[f.name] = !!f.checked;
    else if (f.type === "radio") {
      if (f.checked) data[f.name] = f.value;
    } else if (f.value.trim() !== "") data[f.name] = f.value.trim();
  }
  return Object.keys(data).length ? data : undefined;
}
