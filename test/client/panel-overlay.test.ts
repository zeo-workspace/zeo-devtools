// @vitest-environment happy-dom
// Story 054, task 2.3 — the panel overlay in the app's page (src/client/panel-overlay.ts):
// Interact intercepts nothing; Edit and Comment highlight, keep clicks from the app and select one
// tagged element. Requirements: R2.1, R2.4, R2.6, R3.1–R3.3, R4.1–R4.4, R4.6–R4.9 (Q4, Q5).
//
// Hostile halves first:
//   - Interact registers nothing: click, pointer, key, focus and scroll reach the app
//     un-prevented, and nothing is drawn (R3.1, R3.3);
//   - in Edit and Comment no pointer, mouse, click or dblclick reaches the app (R4.2);
//   - twins sharing one `data-zeo-src` are two selections, the second replacing the first (R4.6);
//   - an untagged element selects nothing (R4.4); a src over 1024 bytes posts nothing (R5.4);
//   - `mode_applied { interact }` is posted only once the capture is gone (R3.2);
//   - a throwing `getBoundingClientRect` neither throws into the page nor logs (R2.6);
//   - nothing goes over Vite's HMR channel (R4.9).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startPanelOverlay } from "../../src/client/panel-overlay.js";

const PANEL = "http://localhost:5199";
type Posted = Record<string, unknown> & { kind: string };
let posted: Posted[] = [];
let onPost: (m: Posted) => void = () => {};
const parent = {
  postMessage: (m: Posted) => {
    posted.push(m);
    onPost(m);
  },
};
const saved = Object.getOwnPropertyDescriptor(window, "parent");
let consoleCalls = 0;
let stop: () => void = () => {};
let appClicks = 0;
let appEvents: string[] = [];

function tagged(tag: string, id: string, src: string | null, component?: string): HTMLElement {
  const el = document.createElement(tag);
  el.id = id;
  if (src !== null) {
    el.setAttribute("data-zeo-src", src);
  }
  if (component !== undefined) {
    el.setAttribute("data-zeo-c", component);
  }
  el.textContent = id;
  return el;
}
const byId = (id: string) => document.getElementById(id)!;

function realClick(el: Element, detail = 1): void {
  const at = { bubbles: true, cancelable: true, composed: true, clientX: 5, clientY: 5 };
  el.dispatchEvent(new PointerEvent("pointerdown", at));
  el.dispatchEvent(new MouseEvent("mousedown", { ...at, detail }));
  el.dispatchEvent(new PointerEvent("pointerup", at));
  el.dispatchEvent(new MouseEvent("mouseup", { ...at, detail }));
  el.dispatchEvent(new MouseEvent("click", { ...at, detail }));
}
const key = (el: Element, k: string) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true });
  el.dispatchEvent(e);
  return e;
};
const mode = (m: string) =>
  window.dispatchEvent(
    new MessageEvent("message", {
      data: { kind: "panel_mode", mode: m },
      origin: PANEL,
      source: parent as unknown as Window,
    }),
  );
const of = (kind: string) => posted.filter((m) => m.kind === kind);

beforeEach(() => {
  posted = [];
  onPost = () => {};
  appClicks = 0;
  appEvents = [];
  consoleCalls = 0;
  Object.defineProperty(window, "parent", { configurable: true, get: () => parent });
  for (const level of ["debug", "info", "warn", "error", "log"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {
      consoleCalls += 1;
    });
  }
  const page = document.createElement("main");
  page.append(
    tagged("button", "save", "src/App.tsx:20:7-22", "App"),
    tagged("li", "item-3", "src/List.tsx:8:5-30", "List"),
    tagged("li", "item-7", "src/List.tsx:8:5-30", "List"),
    tagged("p", "plain-tag", "src/Card.astro:4:2-9"),
    tagged("div", "banner", null),
    tagged("p", "long", `${"d/".repeat(509)}x.tsx:1:1-1`),
  );
  document.body.replaceChildren(page);
  byId("save").addEventListener("click", () => (appClicks += 1));
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick"]) {
    document.addEventListener(type, (e) => appEvents.push(`${type}:${e.defaultPrevented}`));
  }
  stop = startPanelOverlay({ panelOrigin: PANEL });
});

afterEach(() => {
  stop();
  if (saved) {
    Object.defineProperty(window, "parent", saved);
  }
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("start and Interact (R2.1, R3.1, R3.3)", () => {
  it("posts overlay_ready to the panel's origin with no input", () => {
    expect(of("overlay_ready")).toEqual([
      { kind: "overlay_ready", protocol: 1, modes: ["interact", "edit", "comment"] },
    ]);
  });

  it("hostile: Interact from start lets every event through un-prevented and draws nothing", () => {
    realClick(byId("save"));
    byId("save").dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
    expect(appClicks).toBe(1);
    expect(appEvents.every((e) => e.endsWith(":false"))).toBe(true);
    expect(appEvents).toContain("dblclick:false");
    expect(key(byId("save"), "Escape").defaultPrevented).toBe(false);
    byId("save").focus();
    expect(document.activeElement).toBe(byId("save"));
    const scroll = new Event("scroll", { cancelable: true });
    window.dispatchEvent(scroll);
    expect(scroll.defaultPrevented).toBe(false);
    byId("save").dispatchEvent(new PointerEvent("pointermove", { bubbles: true, composed: true }));
    expect(document.documentElement.children).toHaveLength(2); // head and body: no layer host
    expect(of("element_selected")).toEqual([]);
  });
});

describe("Edit and Comment (R4.1–R4.4, R4.6)", () => {
  it("hostile: pointer, mouse, click and dblclick never reach the app", () => {
    mode("edit");
    realClick(byId("save"));
    byId("save").dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
    expect(appClicks).toBe(0);
    expect(appEvents).toEqual([]);
    expect(of("mode_applied")).toEqual([{ kind: "mode_applied", mode: "edit" }]);
  });

  it("hover draws a highlight in a closed shadow root", () => {
    mode("comment");
    byId("save").dispatchEvent(new PointerEvent("pointermove", { bubbles: true, composed: true }));
    const host = [...document.documentElement.children].find(
      (n) => n !== document.head && n !== document.body,
    ) as HTMLElement | undefined;
    expect(host, "the layer's host").toBeTruthy();
    expect(host!.shadowRoot).toBeNull();
  });

  it("a tagged click posts element_selected with src, component, tag and rect", () => {
    mode("edit");
    realClick(byId("save"));
    const [sel] = of("element_selected");
    expect(sel).toMatchObject({
      kind: "element_selected",
      mode: "edit",
      element: { src: "src/App.tsx:20:7-22", component: "App", tag: "button" },
    });
    const rect = (sel!.element as { rect: Record<string, number> }).rect;
    expect(Object.keys(rect).sort()).toEqual(["height", "width", "x", "y"]);
  });

  it("an element without a component posts no component field", () => {
    mode("comment");
    realClick(byId("plain-tag"));
    const element = of("element_selected")[0]!.element as Record<string, unknown>;
    expect(element.mode).toBeUndefined();
    expect("component" in element).toBe(false);
    expect(element.tag).toBe("p");
  });

  it("hostile twins: two elements with one src are two selections, the second replacing", () => {
    mode("edit");
    realClick(byId("item-3"));
    realClick(byId("item-7"));
    expect(of("element_selected")).toHaveLength(2);
    // One selection at a time: Escape clears once, the next Escape is the app's.
    expect(key(byId("item-7"), "Escape").defaultPrevented).toBe(true);
    expect(of("selection_cleared")).toHaveLength(1);
    expect(key(byId("item-7"), "Escape").defaultPrevented).toBe(false);
  });

  it("hostile: an untagged element selects nothing; a src over 1024 bytes posts nothing", () => {
    mode("edit");
    realClick(byId("banner"));
    realClick(byId("long"));
    expect(of("element_selected")).toEqual([]);
    expect(key(byId("banner"), "Escape").defaultPrevented).toBe(false);
  });

  it("a keyboard-made click (detail 0) is kept from the app and selects nothing", () => {
    mode("edit");
    realClick(byId("save"), 0);
    expect(appClicks).toBe(0);
    expect(of("element_selected")).toEqual([]);
  });
});

describe("tech review of 2.3 (R4.2, R3.1)", () => {
  it("hostile: a capture listener the app adds on window after start still sees nothing in Edit", () => {
    const seen: string[] = [];
    window.addEventListener("click", () => seen.push("app-window-capture"), { capture: true });
    mode("edit");
    realClick(byId("save"));
    expect(seen).toEqual([]);
    mode("interact");
    realClick(byId("save"));
    expect(seen).toEqual(["app-window-capture"]);
  });

  it("hostile: auxclick and contextmenu are kept from the app in Comment", () => {
    const seen: string[] = [];
    for (const type of ["auxclick", "contextmenu"]) {
      document.addEventListener(type, () => seen.push(type));
    }
    mode("comment");
    for (const type of ["auxclick", "contextmenu"]) {
      byId("save").dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
    }
    expect(seen).toEqual([]);
  });

  it("hostile: the no-source notice does not stay over the page in Interact", () => {
    // The page cannot read a closed root, so the test keeps the one the layer attaches: without
    // it, this test passed with the hush() fix reverted (fix round 1, 6.3).
    const roots: ShadowRoot[] = [];
    const attach = Element.prototype.attachShadow;
    vi.spyOn(Element.prototype, "attachShadow").mockImplementation(function (
      this: Element,
      init: ShadowRootInit,
    ) {
      const root = attach.call(this, init);
      roots.push(root);
      return root;
    });
    mode("edit");
    realClick(byId("banner"));
    const toast = roots[0]?.querySelector<HTMLElement>(".toast");
    expect(toast?.style.display, "the notice is shown in Edit").toBe("block");
    mode("interact");
    expect(of("mode_applied").at(-1)).toEqual({ kind: "mode_applied", mode: "interact" });
    expect(toast?.style.display, "the notice is gone in Interact").toBe("none");
  });

  it("a selected element the app re-renders away clears the selection on both sides", () => {
    mode("edit");
    realClick(byId("save"));
    byId("save").remove();
    window.dispatchEvent(new Event("scroll"));
    expect(of("selection_cleared")).toHaveLength(1);
    expect(key(document.body, "Escape").defaultPrevented).toBe(false);
  });
});

describe("Escape and mode changes (R4.7, R4.8, R3.2)", () => {
  it("Escape with a selection clears it, is swallowed and posts selection_cleared", () => {
    let appEscapes = 0;
    document.addEventListener("keydown", (e) => (appEscapes += e.key === "Escape" ? 1 : 0));
    mode("edit");
    realClick(byId("save"));
    key(byId("save"), "Escape");
    expect(appEscapes).toBe(0);
    expect(of("selection_cleared")).toHaveLength(1);
    key(byId("save"), "Escape");
    expect(appEscapes).toBe(1);
  });

  it("a mode change clears the selection", () => {
    mode("edit");
    realClick(byId("save"));
    mode("comment");
    expect(key(byId("save"), "Escape").defaultPrevented).toBe(false);
    expect(of("selection_cleared")).toEqual([]);
  });

  it("hostile: mode_applied { interact } is posted only after the capture is gone", () => {
    mode("edit");
    let passed: boolean | undefined;
    onPost = (m) => {
      if (m.kind === "mode_applied" && m.mode === "interact") {
        const before = appClicks;
        realClick(byId("save"));
        passed = appClicks === before + 1;
      }
    };
    mode("interact");
    expect(passed).toBe(true);
    realClick(byId("save"));
    expect(of("element_selected")).toEqual([]);
  });
});

describe("the page is the app's (R2.6, R4.9)", () => {
  it("hostile: a throwing getBoundingClientRect neither throws nor logs", () => {
    byId("save").getBoundingClientRect = () => {
      throw new Error("detached");
    };
    mode("edit");
    expect(() => {
      byId("save").dispatchEvent(
        new PointerEvent("pointermove", { bubbles: true, composed: true }),
      );
      realClick(byId("save"));
    }).not.toThrow();
    expect(of("element_selected")).toEqual([]);
    expect(consoleCalls).toBe(0);
  });

  it("hostile: nothing goes over Vite's HMR channel — the overlay and its imports never touch it", () => {
    // happy-dom has no `import.meta.hot`, so the proof is the source: the overlay, its channel and
    // its layer name no HMR API at all (the standalone picker in index.ts is the only one that may).
    const dir = join(process.cwd(), "src/client");
    for (const file of ["panel-overlay.ts", "panel-channel.ts", "layer.ts"]) {
      const source = readFileSync(join(dir, file), "utf8");
      expect(source, file).not.toMatch(/import\.meta\.hot|hot\.send|zeo:select/);
    }
  });
});
