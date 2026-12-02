// @vitest-environment happy-dom
// Story 054, task 3.5 — the panel↔app channel with BOTH ends running: the real panel page
// (src/panel/main.ts, through test/helpers/panel-harness.ts) and the real in-app overlay
// (`startPanelOverlay({ panelOrigin })`, src/client/panel-overlay.ts), joined by a fake pair of
// windows with distinct origins. Requirements: R1.2, R1.6, R3.2, R4.3, R4.5, R4.7, R4.8, R5.2,
// R5.3 (Q13, Q14); R4.9 and R6.2 are checked on the way. Validation filter:
// `npx vitest run test/panel-app.channel.test.ts`.
//
// The fake (`FakeWindowPair`): happy-dom runs one window, so the panel page and the "app page"
// share it. Each `postMessage` is recorded on a wire and delivered as a browser does: async, as a
// structured clone, with the sender's origin and window, and only when the target origin matches.
// The app's `window.parent`/`top` is the fake panel window; the panel's `iframe.contentWindow
// .postMessage` is replaced. Both ends share one document, so the switcher is driven by keyboard
// (R1.3) — in Edit the overlay would swallow a pointer click on the switcher itself. Every message
// must parse with src/contract-app.ts (`panelToApp`, `appToPanel`); element payloads are read only
// through the fields R4.3 and R5.4 name (`src`, `component`, `tag`).
//
// Hostile halves first:
//   - R5.2: a `panel_mode` from the app's own window, from the panel's origin in another window,
//     from another port, or with a mode that does not exist changes nothing in the page;
//   - R5.3: the overlay's own `element_selected`, replayed from another window with the app's
//     origin, from the iframe's window with another origin, with an extra field, or with a `src`
//     over 1024 UTF-8 bytes (ASCII, and fewer than 1024 characters of two-byte text), shows nothing;
//   - R4.5 (wrongly collapsed): an `element_selected` for Edit while the panel is in Comment is
//     stale — both are selection modes, but not the same one;
//   - R4.6 (wrongly collapsed twins): two tagged elements of one component and one file are two
//     selections, each showing its own line;
//   - converse (wrongly split): the same element selected in Edit and in Comment shows the same line.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { APP_URL, mountPanel, text, unmountPanel, type Harness } from "./helpers/panel-harness.js";

vi.setConfig({ testTimeout: 20_000, hookTimeout: 20_000 });

const APP_ORIGIN = new URL(APP_URL).origin;
const PANEL_ORIGIN = location.origin;
const SAVE_SRC = "src/DraftToolbar.tsx:20:7-22";
const READY_SRC = "src/DraftToolbar.tsx:19:7-19";
const SAVE_LINE = "Selected: DraftToolbar · src/DraftToolbar.tsx:20";
const READY_LINE = "Selected: DraftToolbar · src/DraftToolbar.tsx:19";
const NOT_ANSWERED = "The page overlay did not answer.";

type Msg = Record<string, unknown> & { kind?: unknown };
type Hop = { dir: "panel→app" | "app→panel"; data: Msg; targetOrigin: unknown; delivered: boolean };

/** Two windows of distinct origins on one happy-dom window: the panel's and the app's. */
class FakeWindowPair {
  readonly wire: Hop[] = [];
  /** The panel's window as the app sees it (`window.parent`, `window.top`). */
  readonly panelWindow = {
    postMessage: (data: unknown, target?: unknown) => this.fromApp(data, target),
  };
  /** Called synchronously when the app posts, before delivery (R3.2's ordering probe). */
  onAppPost: (data: Msg) => void = () => {};
  private iframe: HTMLIFrameElement | null = null;
  private saved: Array<[string, PropertyDescriptor | undefined]> = [];

  attach(iframe: HTMLIFrameElement): void {
    this.iframe = iframe;
    Object.defineProperty(iframe.contentWindow, "postMessage", {
      configurable: true,
      value: (data: unknown, target?: unknown) => this.fromPanel(data, target),
    });
    for (const name of ["parent", "top"]) {
      this.saved.push([name, Object.getOwnPropertyDescriptor(window, name)]);
      Object.defineProperty(window, name, { configurable: true, get: () => this.panelWindow });
    }
  }

  restore(): void {
    for (const [name, d] of this.saved) {
      if (d) {
        Object.defineProperty(window, name, d);
      }
    }
  }

  get appWindow(): unknown {
    return this.iframe?.contentWindow;
  }

  /** A message as a browser delivers it to the window this happy-dom page stands for. */
  deliver(data: unknown, origin: string, source: unknown): void {
    const copy: unknown = structuredClone(data);
    setTimeout(() => {
      window.dispatchEvent(
        new MessageEvent("message", { data: copy, origin, source: source as Window }),
      );
    }, 0);
  }

  private matches(target: unknown, receiver: string, sender: string): boolean {
    return target === "*" || target === receiver || (target === "/" && sender === receiver);
  }

  private fromApp(data: unknown, target: unknown): void {
    const delivered = this.matches(target, PANEL_ORIGIN, APP_ORIGIN);
    this.wire.push({ dir: "app→panel", data: data as Msg, targetOrigin: target, delivered });
    this.onAppPost(data as Msg);
    if (delivered) {
      this.deliver(data, APP_ORIGIN, this.appWindow);
    }
  }

  private fromPanel(data: unknown, target: unknown): void {
    const delivered = this.matches(target, APP_ORIGIN, PANEL_ORIGIN);
    this.wire.push({ dir: "panel→app", data: data as Msg, targetOrigin: target, delivered });
    if (delivered) {
      this.deliver(data, PANEL_ORIGIN, this.panelWindow);
    }
  }

  sent(dir: Hop["dir"], kind: string): Msg[] {
    return this.wire.filter((h) => h.dir === dir && h.data?.kind === kind).map((h) => h.data);
  }
}

type Schema = { safeParse(v: unknown): { success: boolean } };
let contract: {
  panelToApp: Schema;
  appToPanel: Schema;
  PANEL_MODES: unknown;
  APP_PROTOCOL: unknown;
};

const pair = new FakeWindowPair();
let h: Harness;
let saves = 0;
let appEscapes = 0;
let consoleCalls: unknown[][] = [];
const byId = (id: string) => document.getElementById(id)!;

function tagged(tag: string, id: string, src: string | null, label: string): HTMLElement {
  const el = document.createElement(tag);
  el.id = id;
  if (src !== null) {
    el.setAttribute("data-zeo-src", src);
    el.setAttribute("data-zeo-c", "DraftToolbar");
  }
  el.textContent = label;
  return el;
}

/** A real operator click: pointer and mouse down/up, then a click with `detail` 1. */
function realClick(el: Element): void {
  const at = { bubbles: true, cancelable: true, composed: true, clientX: 5, clientY: 5 };
  el.dispatchEvent(new PointerEvent("pointerdown", at));
  el.dispatchEvent(new MouseEvent("mousedown", { ...at, detail: 1 }));
  el.dispatchEvent(new PointerEvent("pointerup", at));
  el.dispatchEvent(new MouseEvent("mouseup", { ...at, detail: 1 }));
  el.dispatchEvent(new MouseEvent("click", { ...at, detail: 1 }));
}

function escape(el: Element): void {
  el.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
}

const nameOf = (el: Element) => (el.getAttribute("aria-label") ?? el.textContent ?? "").trim();
const isDisabled = (el: Element) =>
  el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true";
const isChecked = (el: Element) => el.getAttribute("aria-checked") === "true";

/** The switcher option named `name`, found as an operator's assistive technology finds it. */
function radio(name: string): HTMLElement {
  const el = [...document.querySelectorAll('[role="radio"]')].find((r) => nameOf(r) === name);
  expect(el, `a radio named ${name} in the panel`).toBeTruthy();
  return el as HTMLElement;
}

const MODES = ["Interact", "Edit", "Comment"] as const;
type ModeName = (typeof MODES)[number];
const checkedMode = (): ModeName | undefined => MODES.find((m) => isChecked(radio(m)));

/** Moves the switcher to `target` with the arrow keys, from the checked option (R1.3). */
async function choose(target: ModeName): Promise<void> {
  for (let i = 0; i < 3 && checkedMode() !== target; i++) {
    const current = checkedMode() ?? "Interact";
    const from = radio(current);
    from.focus();
    const key = MODES.indexOf(target) > MODES.indexOf(current) ? "ArrowRight" : "ArrowLeft";
    (document.activeElement ?? from).dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
    await h.settle();
  }
  expect(checkedMode(), `the switcher reached ${target}`).toBe(target);
}

/** Waits for the overlay to acknowledge `mode` on the wire, after the first `after` acks. */
async function applied(mode: string, after: number): Promise<void> {
  await vi.waitFor(
    () =>
      expect(
        pair
          .sent("app→panel", "mode_applied")
          .slice(after)
          .some((m) => m.mode === mode),
      ).toBe(true),
    { timeout: 1500 },
  );
}

const selectedLine = () => /Selected: /.test(text());
const showsLine = (line: string) =>
  vi.waitFor(() => expect(text()).toContain(line), { timeout: 1500 });
const showsNoLine = () => vi.waitFor(() => expect(selectedLine()).toBe(false), { timeout: 1500 });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  consoleCalls = [];
  for (const level of ["debug", "info", "warn", "error", "log"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      consoleCalls.push(args);
    });
  }
  contract = (await import("../src/contract-app.js")) as unknown as typeof contract;
  h = await mountPanel();
  await vi.waitFor(() => expect(document.querySelector("iframe")).not.toBeNull(), {
    timeout: 2000,
  });
  pair.attach(document.querySelector("iframe")!);
  await h.settle();

  // The app page: two tagged elements of one component and file (lines 19 and 20), one untagged.
  const page = document.createElement("section");
  page.id = "app-page";
  page.append(
    tagged("p", "ready", READY_SRC, "Draft ready"),
    tagged("button", "save", SAVE_SRC, "Save draft"),
    tagged("div", "static-banner", null, "Static banner"),
  );
  document.body.append(page);
  byId("save").addEventListener("click", () => {
    saves += 1;
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      appEscapes += 1;
    }
  });
});

afterAll(() => {
  pair.restore();
  window.dispatchEvent(new Event("pagehide"));
  unmountPanel();
  vi.restoreAllMocks();
});

describe("ready: the overlay's overlay_ready reaches the switcher", () => {
  it("before the overlay reports, Interact is selected and Edit and Comment are disabled (R1.1, R1.4)", () => {
    expect(document.querySelector('[role="radiogroup"]'), "the mode switcher").not.toBeNull();
    expect(isChecked(radio("Interact"))).toBe(true);
    expect(isDisabled(radio("Edit"))).toBe(true);
    expect(isDisabled(radio("Comment"))).toBe(true);
  });

  it("the overlay starts without any input and its overlay_ready enables Edit and Comment (R2.1, R5.3)", async () => {
    const mod = (await import("../src/client/panel-overlay.js")) as {
      startPanelOverlay(o: { panelOrigin: string }): unknown;
    };
    mod.startPanelOverlay({ panelOrigin: PANEL_ORIGIN });
    await vi.waitFor(() => expect(pair.sent("app→panel", "overlay_ready")).toHaveLength(1), {
      timeout: 1500,
    });
    const ready = pair.sent("app→panel", "overlay_ready")[0]!;
    expect(ready.protocol).toBe(contract.APP_PROTOCOL);
    expect(ready.modes).toEqual(contract.PANEL_MODES);
    await vi.waitFor(() => expect(isDisabled(radio("Edit"))).toBe(false), { timeout: 1500 });
    expect(isDisabled(radio("Comment"))).toBe(false);
    expect(isChecked(radio("Interact"))).toBe(true);
  });
});

describe("hostile: a panel_mode the overlay must not obey (R5.2)", () => {
  it("from the app's own window, another window of the panel's origin, another port, or with an unknown mode", async () => {
    await h.settle();
    const edit = { kind: "panel_mode", mode: "edit" };
    pair.deliver(edit, APP_ORIGIN, window); // a script in the app posting to itself
    pair.deliver(edit, PANEL_ORIGIN, { postMessage() {} }); // a popup or frame of the panel's origin
    pair.deliver(edit, "http://localhost:3001", pair.panelWindow); // same host, another port
    pair.deliver(edit, "null", pair.panelWindow);
    pair.deliver({ kind: "panel_mode", mode: "admin" }, PANEL_ORIGIN, pair.panelWindow);
    pair.deliver({ kind: "panel_mode", mode: "edit", send: true }, PANEL_ORIGIN, pair.panelWindow);
    pair.deliver(JSON.stringify(edit), PANEL_ORIGIN, pair.panelWindow);
    await h.settle();
    expect(pair.sent("app→panel", "mode_applied").filter((m) => m.mode !== "interact")).toEqual([]);
    expect(checkedMode(), "the panel's switcher did not move either").toBe("Interact");
    const before = saves;
    realClick(byId("save"));
    expect(saves, "the overlay is still in Interact: the app's click handler ran").toBe(before + 1);
    expect(pair.sent("app→panel", "element_selected")).toHaveLength(0);
  });
});

let editSelected: Msg | undefined;
let commentSelected: Msg | undefined;
let cleared: Msg | undefined;

describe("benign: Interact → Edit → select → Escape → Comment, across the wire", () => {
  it("Interact passes a click through and posts nothing (R3.1)", async () => {
    const before = saves;
    realClick(byId("save"));
    await h.settle();
    expect(saves).toBe(before + 1);
    expect(pair.sent("app→panel", "element_selected")).toHaveLength(0);
  });

  it("choosing Edit posts panel_mode { edit } to the app's origin; the acknowledgement keeps Edit past 2 s (R1.2, R1.7)", async () => {
    const acks = pair.sent("app→panel", "mode_applied").length;
    await choose("Edit");
    const posted = pair.wire
      .filter((w) => w.dir === "panel→app" && w.data?.kind === "panel_mode")
      .at(-1);
    expect(posted?.data).toEqual({ kind: "panel_mode", mode: "edit" });
    expect(posted?.targetOrigin).toBe(APP_ORIGIN);
    await applied("edit", acks);
    await wait(2300);
    expect(checkedMode()).toBe("Edit");
    expect(text()).not.toContain(NOT_ANSWERED);
  });

  it("an untagged element selects nothing (R4.4)", async () => {
    expect(checkedMode(), "in Edit").toBe("Edit");
    realClick(byId("static-banner"));
    await h.settle();
    expect(pair.sent("app→panel", "element_selected")).toHaveLength(0);
    expect(selectedLine()).toBe(false);
  });

  it("a click on a tagged element is kept from the app and shows Selected: <component> · <file>:<line> (R4.2, R4.3, R4.5)", async () => {
    const before = saves;
    realClick(byId("save"));
    await showsLine(SAVE_LINE);
    expect(saves, "the app's click handler did not run").toBe(before);
    editSelected = pair.sent("app→panel", "element_selected").at(-1);
    expect(editSelected?.mode).toBe("edit");
    const element = editSelected?.element as Record<string, unknown> | undefined;
    expect(element?.src).toBe(SAVE_SRC);
    expect(element?.component).toBe("DraftToolbar");
    expect(String(element?.tag).toLowerCase()).toBe("button");
  });

  it("hostile twins: another element of the same component and file replaces it and shows ITS line (R4.6)", async () => {
    realClick(byId("ready"));
    await showsLine(READY_LINE);
    expect(text()).not.toContain(SAVE_LINE);
    realClick(byId("save"));
    await showsLine(SAVE_LINE);
    expect(text()).not.toContain(READY_LINE);
  });

  it("Escape with a selection clears both sides and stays in the page; without one it reaches the app (R4.7)", async () => {
    const escapes = appEscapes;
    escape(byId("save"));
    await vi.waitFor(
      () => expect(pair.sent("app→panel", "selection_cleared").length).toBeGreaterThan(0),
      { timeout: 1500 },
    );
    cleared = pair.sent("app→panel", "selection_cleared").at(-1);
    await showsNoLine();
    expect(appEscapes, "the Escape that cleared a selection is the overlay's").toBe(escapes);
    escape(byId("save"));
    await h.settle();
    expect(appEscapes, "with nothing selected, Escape is the app's").toBe(escapes + 1);
  });

  it("a mode change clears the selection on both sides (R4.8)", async () => {
    realClick(byId("save"));
    await showsLine(SAVE_LINE);
    const acks = pair.sent("app→panel", "mode_applied").length;
    await choose("Comment");
    await applied("comment", acks);
    await showsNoLine();
    const escapes = appEscapes;
    escape(byId("save"));
    await h.settle();
    expect(appEscapes, "the overlay holds no selection after the mode change").toBe(escapes + 1);
  });

  it("converse: the same element selected in Comment shows the same line as in Edit", async () => {
    const before = saves;
    realClick(byId("save"));
    await showsLine(SAVE_LINE);
    expect(saves).toBe(before);
    commentSelected = pair.sent("app→panel", "element_selected").at(-1);
    expect(commentSelected?.mode).toBe("comment");
  });
});

describe("hostile: the overlay's own messages, replayed where the panel must not accept them", () => {
  const clearLine = async () => {
    expect(cleared, "a selection_cleared captured from the overlay").toBeTruthy();
    pair.deliver(cleared, APP_ORIGIN, pair.appWindow);
    await showsNoLine();
  };

  it("an Edit selection while the panel is in Comment is stale and dropped (R4.5)", async () => {
    expect(editSelected, "an element_selected captured in Edit").toBeTruthy();
    await clearLine();
    pair.deliver(editSelected, APP_ORIGIN, pair.appWindow);
    await h.settle();
    expect(selectedLine()).toBe(false);
  });

  it("another window, another origin, an extra field or a src over 1024 UTF-8 bytes are dropped (R5.3, R5.8)", async () => {
    expect(commentSelected, "an element_selected captured in Comment").toBeTruthy();
    const msg = commentSelected!;
    const element = msg.element as Record<string, unknown>;
    const withSrc = (src: string) => ({ ...msg, element: { ...element, src } });
    pair.deliver(msg, APP_ORIGIN, window); // a nested frame or popup of the app's origin
    pair.deliver(msg, "http://localhost:5174", pair.appWindow); // the iframe, another origin
    pair.deliver({ ...msg, send: true }, APP_ORIGIN, pair.appWindow);
    pair.deliver(withSrc(`${"d/".repeat(509)}x.tsx:1:1-1`), APP_ORIGIN, pair.appWindow);
    // 530 characters, 1050 UTF-8 bytes: a character count would let it through.
    pair.deliver(withSrc(`${"é".repeat(520)}.tsx:1:1-1`), APP_ORIGIN, pair.appWindow);
    await h.settle();
    expect(selectedLine()).toBe(false);
  });

  it("benign: the same message from the iframe's window with the app's origin is shown", async () => {
    pair.deliver(commentSelected, APP_ORIGIN, pair.appWindow);
    await showsLine(SAVE_LINE);
  });
});

describe("reload and back to Interact", () => {
  it("after the iframe reloads, a new overlay_ready makes the panel post the current mode again (R1.6)", async () => {
    const ready = pair.sent("app→panel", "overlay_ready")[0];
    expect(ready, "the overlay's overlay_ready").toBeTruthy();
    const modes = pair.sent("panel→app", "panel_mode").length;
    document.querySelector("iframe")!.dispatchEvent(new Event("load"));
    pair.deliver(ready, APP_ORIGIN, pair.appWindow);
    await vi.waitFor(
      () =>
        expect(pair.sent("panel→app", "panel_mode").slice(modes)).toContainEqual({
          kind: "panel_mode",
          mode: "comment",
        }),
      { timeout: 1500 },
    );
    await wait(2300);
    expect(checkedMode(), "the mode survives the reload").toBe("Comment");
  });

  it("Interact: the capture is gone BEFORE mode_applied { interact } is posted (R3.2)", async () => {
    let passedAtAck: boolean | undefined;
    pair.onAppPost = (data) => {
      if (data?.kind === "mode_applied" && data.mode === "interact" && passedAtAck === undefined) {
        const before = saves;
        realClick(byId("save"));
        passedAtAck = saves === before + 1;
      }
    };
    await choose("Edit");
    await choose("Interact");
    await vi.waitFor(() => expect(passedAtAck).toBeDefined(), { timeout: 1500 });
    pair.onAppPost = () => {};
    expect(passedAtAck, "a click made as mode_applied { interact } is posted reaches the app").toBe(
      true,
    );
    await showsNoLine();
  });
});

describe("the wire as a whole", () => {
  it("every message parses with its direction's schema and goes to the exact other origin, never *", () => {
    expect(pair.wire.length).toBeGreaterThan(0);
    for (const hop of pair.wire) {
      const schema = hop.dir === "panel→app" ? contract.panelToApp : contract.appToPanel;
      expect(schema.safeParse(hop.data).success, `${hop.dir} ${JSON.stringify(hop.data)}`).toBe(
        true,
      );
      expect(hop.targetOrigin, `${hop.dir} ${String(hop.data?.kind)}`).toBe(
        hop.dir === "panel→app" ? APP_ORIGIN : PANEL_ORIGIN,
      );
    }
  });

  it("nothing reached a thread, and no log line carries element data (R4.9, R5.7, R6.2)", () => {
    expect(
      pair.sent("app→panel", "element_selected").length,
      "selections were made",
    ).toBeGreaterThan(0);
    const actions = new Set(["send", "cancel", "authorize", "create_thread", "subscribe"]);
    expect(h.rpcs.filter((r) => actions.has(r.msg.kind))).toEqual([]);
    expect(JSON.stringify(h.rpcs)).not.toContain("DraftToolbar");
    const logged = JSON.stringify(consoleCalls);
    expect(logged).not.toContain("DraftToolbar");
    expect(logged).not.toContain("Save draft");
  });
});
