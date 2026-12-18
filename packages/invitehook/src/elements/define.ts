/**
 * `<invitehook-waitlist>` and `<invitehook-verify>`: drop-in Web Components that work in plain
 * HTML, Astro, Vue/Nuxt, Svelte, Solid and React 19, with no framework of their own.
 *
 * The classes are created inside `defineInvitehookElements()`, never at module top level, so
 * importing this file is safe where `HTMLElement` doesn't exist (server rendering, Workers).
 */
import { createInvitehook, type InvitehookClient } from "../client.js";
import { type InvitehookError } from "../errors.js";
import { runConfirm, runJoin } from "../flows.js";
import type { JoinStatus } from "../types.js";
import { collectData, ordinal, successCopy, type FieldLike } from "./model.js";

/** Shared look: inherits the page's font and colours, themable through custom properties and ::part(). */
const BASE_CSS = `
:host{display:block;font:inherit;color:inherit;--ih-accent:CanvasText;--ih-accent-ink:Canvas;--ih-border:color-mix(in srgb,currentColor 25%,transparent);--ih-radius:8px;--ih-gap:10px;--ih-error:#c8151b}
:host([hidden]){display:none}
*{box-sizing:border-box}
form,.done{display:grid;gap:var(--ih-gap)}
label{font-weight:500}
.row{display:flex;flex-wrap:wrap;gap:var(--ih-gap)}
input[type=email],input[type=text]{flex:1 1 14rem;min-width:0;font:inherit;font-size:max(16px,1em);color:inherit;background:transparent;border:1px solid var(--ih-border);border-radius:var(--ih-radius);padding:.7em .9em;min-height:44px}
input:focus-visible,button:focus-visible{outline:2px solid var(--ih-accent);outline-offset:2px}
button{font:inherit;font-weight:600;cursor:pointer;border:0;border-radius:var(--ih-radius);padding:.7em 1.2em;min-height:44px;background:var(--ih-accent);color:var(--ih-accent-ink)}
button[disabled]{opacity:.6;cursor:progress}
button.quiet{background:transparent;color:inherit;border:1px solid var(--ih-border)}
.check{display:flex;gap:.6em;align-items:flex-start;font-weight:400}
.check input{width:1.1em;height:1.1em;margin-top:.2em}
.note{margin:0;opacity:.75;font-size:.92em}
.error{margin:0;color:var(--ih-error)}
.title{margin:0;font-size:1.35em;font-weight:700;line-height:1.2}
.text{margin:0}
.rank{margin:0;font-size:2.4em;font-weight:700;line-height:1}
.link{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.92em;overflow-wrap:anywhere}
[hidden]{display:none!important}
`;

const sheet = (css: string): HTMLStyleElement => {
  const style = document.createElement("style");
  style.textContent = css;
  return style;
};

/** Makes an element with optional class, part, text and attributes. Text is always textContent. */
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { cls?: string; part?: string; text?: string; attrs?: Record<string, string> } = {},
  children: Node[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.cls) node.className = props.cls;
  if (props.part) node.setAttribute("part", props.part);
  if (props.text !== undefined) node.textContent = props.text;
  for (const [k, v] of Object.entries(props.attrs ?? {})) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

let uid = 0;

export interface DefineOptions {
  /** Tag name for the join form. Default `invitehook-waitlist`. */
  waitlistTag?: string;
  /** Tag name for the verify page widget. Default `invitehook-verify`. */
  verifyTag?: string;
}

/** Detail of the `invitehook:joined` event. */
export interface JoinedDetail {
  status: JoinStatus;
  email: string;
}

/**
 * Registers `<invitehook-waitlist>` and `<invitehook-verify>`. Safe to call more than once and
 * anywhere: it does nothing without `customElements` (server rendering) or when the tags are taken.
 * Importing `invitehook/elements` calls it for you.
 */
export function defineInvitehookElements(options: DefineOptions = {}): void {
  const registry = (globalThis as { customElements?: CustomElementRegistry }).customElements;
  if (!registry || typeof HTMLElement === "undefined") return;

  /** The client from the element's attributes, built once they're all there. */
  abstract class Base extends HTMLElement {
    protected client: InvitehookClient | null = null;
    protected root: ShadowRoot;
    constructor() {
      super();
      this.root = this.attachShadow({ mode: "open" });
    }
    protected attr(name: string, fallback = ""): string {
      return this.getAttribute(name) ?? fallback;
    }
    protected getClient(): InvitehookClient | null {
      if (this.client) return this.client;
      const publishableKey = this.getAttribute("publishable-key") ?? undefined;
      try {
        this.client = createInvitehook({
          publishableKey,
          baseUrl: this.getAttribute("base-url") ?? undefined,
          shareUrl: this.getAttribute("share-url") ?? undefined,
        });
        if (!publishableKey) throw new Error("publishable-key attribute missing");
        return this.client;
      } catch (err) {
        this.client = null;
        console.error(`<${this.localName}>: set the publishable-key attribute to your pk_… key.`, err);
        return null;
      }
    }
    protected emit(type: string, detail: unknown): boolean {
      return this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true, cancelable: true }));
    }
  }

  class Waitlist extends Base {
    #form!: HTMLFormElement;
    #email!: HTMLInputElement;
    #code!: HTMLInputElement;
    #codeField!: HTMLElement;
    #consent!: HTMLInputElement;
    #consentField!: HTMLElement;
    #invited!: HTMLElement;
    #button!: HTMLButtonElement;
    #error!: HTMLElement;
    #done!: HTMLElement;
    #title!: HTMLElement;
    #text!: HTMLElement;
    #controller: AbortController | null = null;

    connectedCallback(): void {
      if (!this.#form) this.#render();
      this.#sync();
      const ref = this.getClient()?.refCode ?? null;
      this.#invited.hidden = !ref;
      if (ref && !this.#code.value) this.#code.value = ref;
    }

    disconnectedCallback(): void {
      this.#cancel();
    }

    /** Drops a submission in flight; its answer is ignored (the aborted-signal check below). */
    #cancel(): void {
      this.#controller?.abort();
      this.#controller = null;
      if (this.#button) this.#button.disabled = false;
      this.removeAttribute("aria-busy");
    }

    static get observedAttributes(): string[] {
      return ["label", "placeholder", "button-label", "code-field", "consent", "invited-text"];
    }

    attributeChangedCallback(): void {
      if (this.#form) this.#sync();
    }

    #render(): void {
      const id = `ih${++uid}`;
      this.#email = el("input", { part: "input", attrs: { id: `${id}-e`, type: "email", name: "email", autocomplete: "email", required: "" } });
      this.#button = el("button", { part: "button", attrs: { type: "submit" } });
      this.#code = el("input", { part: "input", attrs: { id: `${id}-c`, type: "text", name: "code", autocomplete: "off", autocapitalize: "characters", spellcheck: "false" } });
      this.#codeField = el("div", { cls: "field" }, [el("label", { part: "label", text: "Invite code (optional)", attrs: { for: `${id}-c` } }), el("div", { cls: "row" }, [this.#code])]);
      this.#consent = el("input", { attrs: { id: `${id}-m`, type: "checkbox" } });
      this.#consentField = el("label", { cls: "check", part: "consent", attrs: { for: `${id}-m` } }, [this.#consent, el("span")]);
      this.#invited = el("p", { cls: "note", part: "invited" });
      this.#error = el("p", { cls: "error", part: "error", attrs: { role: "alert" } });
      this.#error.hidden = true;
      this.#form = el("form", { part: "form", attrs: { novalidate: "" } }, [
        this.#invited,
        el("label", { part: "label", attrs: { for: `${id}-e`, id: `${id}-l` } }),
        el("div", { cls: "row" }, [this.#email, this.#button]),
        el("slot", { attrs: { name: "fields" } }),
        this.#codeField,
        this.#consentField,
        this.#error,
      ]);
      this.#title = el("p", { cls: "title", part: "success-title" });
      this.#text = el("p", { cls: "text", part: "success-text" });
      this.#done = el("div", { cls: "done", part: "success", attrs: { tabindex: "-1" } }, [
        el("slot", { attrs: { name: "success" } }, [this.#title, this.#text]),
      ]);
      this.#done.hidden = true;
      const live = el("div", { attrs: { "aria-live": "polite" } }, [this.#done]);
      this.root.append(sheet(BASE_CSS), this.#form, live);
      this.#form.addEventListener("submit", (e) => {
        e.preventDefault();
        void this.submit();
      });
    }

    #sync(): void {
      const label = this.#form.querySelector("label[id]") as HTMLLabelElement;
      label.textContent = this.attr("label", "Email");
      this.#email.placeholder = this.attr("placeholder", "you@example.com");
      this.#button.textContent = this.attr("button-label", "Join the waitlist");
      this.#codeField.hidden = !this.hasAttribute("code-field");
      const consent = this.getAttribute("consent");
      this.#consentField.hidden = !consent;
      (this.#consentField.lastChild as HTMLElement).textContent = consent ?? "";
      this.#invited.textContent = this.attr("invited-text", "You were invited by a friend.");
    }

    /** Submits the form, as the button does. Resolves when the join has settled. */
    async submit(): Promise<void> {
      const client = this.getClient();
      if (!client) return this.#showError("This form isn't set up yet.");
      const email = this.#email.value.trim();
      if (!email || !this.#email.checkValidity()) {
        this.#email.focus();
        return this.#showError("Please enter a valid email address.");
      }
      const typed = this.#code.value.trim();
      // A code we filled in from the link stays "automatic", so a stale one can't block the join.
      const refCode = this.#codeField.hidden || !typed || typed === client.refCode ? undefined : typed;
      const fields = (this.#form.querySelector("slot[name=fields]") as HTMLSlotElement)
        .assignedElements({ flatten: true })
        .flatMap((n) => [n, ...Array.from(n.querySelectorAll("[name]"))])
        .filter((n): n is HTMLInputElement => "name" in n && "value" in n && !!(n as HTMLInputElement).name);
      const data = collectData(fields as unknown as FieldLike[]);

      this.#controller?.abort();
      const ac = new AbortController();
      this.#controller = ac;
      this.#button.disabled = true;
      this.#error.hidden = true;
      this.setAttribute("aria-busy", "true");
      const state = await runJoin(
        client,
        {
          email,
          ...(refCode ? { ref_code: refCode } : {}),
          ...(data ? { data } : {}),
          ...(this.#consentField.hidden ? {} : { marketing_consent: this.#consent.checked }),
        },
        () => {},
        { signal: ac.signal },
      );
      if (ac.signal.aborted) return;
      this.#button.disabled = false;
      this.removeAttribute("aria-busy");

      if (state.status === "error") return this.#fail(state.error, ac.signal);
      if (state.status !== "success") return;
      const status = state.result.status;
      const detail: JoinedDetail = { status, email };
      const proceed = this.emit("invitehook:joined", detail);
      // A listener may have called reset() or removed the element: then this submission is over.
      if (ac.signal.aborted) return;
      const next = this.getAttribute("success-url");
      if (proceed && next) {
        location.assign(next);
        return;
      }
      const key = { PENDING_VERIFY: "pending", VERIFIED: "verified", ACCEPTED: "accepted" }[status];
      const copy = successCopy(status, {
        [status]: { title: this.getAttribute(`${key}-title`) ?? undefined, text: this.getAttribute(`${key}-text`) ?? undefined },
      });
      this.#title.textContent = copy.title;
      this.#text.textContent = copy.text;
      this.#form.hidden = true;
      this.#done.hidden = false;
      this.setAttribute("state", "success");
      this.#done.focus();
    }

    #fail(error: InvitehookError, signal?: AbortSignal): void {
      this.emit("invitehook:error", { error });
      if (signal?.aborted) return;
      this.#showError(error.userMessage);
      if (error.code === "invalid_request") this.#email.focus();
      if (error.code === "invalid_code" || error.code === "conflict") this.#code.focus();
    }

    #showError(message: string): void {
      this.#error.textContent = message;
      this.#error.hidden = false;
      this.setAttribute("state", "error");
    }

    /** Shows the empty form again. */
    reset(): void {
      this.#cancel();
      this.#form.reset();
      this.#form.hidden = false;
      this.#done.hidden = true;
      this.#error.hidden = true;
      this.removeAttribute("state");
    }
  }

  class Verify extends Base {
    #status!: HTMLElement;
    #rank!: HTMLElement;
    #title!: HTMLElement;
    #text!: HTMLElement;
    #share!: HTMLElement;
    #link!: HTMLElement;
    #copy!: HTMLButtonElement;
    #native!: HTMLButtonElement;
    #again!: HTMLAnchorElement;
    #url = "";
    #started = false;

    connectedCallback(): void {
      if (!this.#status) this.#render();
      if (this.#started || this.hasAttribute("manual")) return;
      this.#started = true;
      void this.confirm();
    }

    #render(): void {
      this.#rank = el("p", { cls: "rank", part: "rank" });
      this.#title = el("p", { cls: "title", part: "title" });
      this.#text = el("p", { cls: "text", part: "text" });
      this.#link = el("p", { cls: "link", part: "share-link" });
      this.#copy = el("button", { part: "button", text: "Copy link", attrs: { type: "button" } });
      this.#native = el("button", { cls: "quiet", part: "button", text: "Share", attrs: { type: "button" } });
      this.#native.hidden = typeof navigator === "undefined" || typeof navigator.share !== "function";
      this.#share = el("div", { cls: "done", part: "share" }, [
        el("p", { cls: "text", text: this.attr("share-text", "Move up by sharing your link:") }),
        this.#link,
        el("div", { cls: "row" }, [this.#copy, this.#native]),
      ]);
      this.#again = el("a", { part: "join-again", text: "Join again for a fresh link" });
      this.#status = el("div", { cls: "done", part: "status", attrs: { "aria-live": "polite" } }, [
        this.#rank,
        this.#title,
        this.#text,
        this.#again,
      ]);
      this.root.append(sheet(BASE_CSS), this.#status, this.#share);
      this.#show({ title: "Confirming your address…" });
      this.#copy.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(this.#url);
          this.#copy.textContent = "Copied";
        } catch {
          this.#copy.textContent = "Select the link to copy it";
        }
        setTimeout(() => (this.#copy.textContent = "Copy link"), 1800);
      });
      this.#native.addEventListener("click", () => {
        navigator.share?.({ url: this.#url, title: document.title }).catch(() => {});
      });
    }

    #show(o: { rank?: string; title: string; text?: string; share?: string; again?: boolean }): void {
      this.#rank.textContent = o.rank ?? "";
      this.#rank.hidden = !o.rank;
      this.#title.textContent = o.title;
      this.#text.textContent = o.text ?? "";
      this.#text.hidden = !o.text;
      this.#url = o.share ?? "";
      this.#link.textContent = this.#url;
      this.#share.hidden = !o.share;
      const joinUrl = this.getAttribute("join-url");
      this.#again.hidden = !(o.again && joinUrl);
      if (joinUrl) this.#again.href = joinUrl;
    }

    /** Spends the token (from the `token` attribute or `?token=`). Runs on load unless `manual` is set. */
    async confirm(): Promise<void> {
      if (!this.#status) this.#render();
      const client = this.getClient();
      if (!client) return this.#show({ title: "This page isn't set up yet." });
      this.setAttribute("state", "confirming");
      const state = await runConfirm(client, this.getAttribute("token"), () => {});
      this.setAttribute("state", state.status);
      if (state.status === "confirmed") {
        const entry = state.entry;
        this.emit("invitehook:confirmed", { entry });
        const accepted = entry.status === "ACCEPTED";
        this.#show({
          rank: entry.rank ? `#${entry.rank}` : undefined,
          title: accepted
            ? this.attr("accepted-title", "You're in")
            : entry.rank
              ? this.attr("confirmed-title", `You're ${ordinal(entry.rank)} in line`)
              : this.attr("confirmed-title", "Your address is confirmed"),
          text: accepted ? this.attr("accepted-text", "Your access is ready.") : this.attr("confirmed-text", ""),
          share: entry.share_url ?? undefined,
        });
      } else if (state.status === "expired") {
        this.emit("invitehook:error", { error: state.error });
        this.#show({ title: "This link has expired", text: "Confirmation links last 24 hours.", again: true });
      } else if (state.status === "error") {
        this.emit("invitehook:error", { error: state.error });
        this.#show({
          title: state.error.code === "invalid_request" ? "No confirmation link here" : "We couldn't confirm your address",
          text: state.error.code === "invalid_request" ? "Open this page from the link in your email." : state.error.userMessage,
          again: true,
        });
      }
    }
  }

  const waitlistTag = options.waitlistTag ?? "invitehook-waitlist";
  const verifyTag = options.verifyTag ?? "invitehook-verify";
  if (!registry.get(waitlistTag)) registry.define(waitlistTag, Waitlist);
  if (!registry.get(verifyTag)) registry.define(verifyTag, Verify);
}
