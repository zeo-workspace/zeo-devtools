// @vitest-environment happy-dom
// Story 054, task 2.4 — the one client entry the plugin's virtual module calls
// (src/client/entry.ts). Inside the panel the overlay starts and story 033's picker does not;
// anywhere else, the picker as before. Requirements: R2.1, R2.2, R2.3 (Q3, Q5).
//
// Hostile halves first: "inside the panel" needs BOTH a panel origin from the plugin AND a frame
// (assumption A5) — framed without an origin, or given an origin but not framed, is the
// standalone picker; and inside the panel no floating button, no shortcut and no HMR send exist.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
vi.mock("../../src/client/index.js", () => ({
  mount: vi.fn(() => calls.push("mount")),
}));
vi.mock("../../src/client/bridge.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/client/bridge.js")>()),
  startBridge: vi.fn(() => {
    calls.push("bridge");
    return () => {};
  }),
}));
vi.mock("../../src/client/panel-overlay.js", () => ({
  startPanelOverlay: vi.fn(() => {
    calls.push("overlay");
    return () => {};
  }),
}));

const { start } = await import("../../src/client/entry.js");
const { mount } = await import("../../src/client/index.js");
const { startBridge } = await import("../../src/client/bridge.js");
const { startPanelOverlay } = await import("../../src/client/panel-overlay.js");

const PANEL = "http://localhost:5199";
const saved = Object.getOwnPropertyDescriptor(window, "parent");
const frame = (framed: boolean) =>
  Object.defineProperty(window, "parent", {
    configurable: true,
    get: () => (framed ? { postMessage() {} } : window),
  });

beforeEach(() => {
  calls.length = 0;
  vi.clearAllMocks();
});
afterEach(() => {
  if (saved) {
    Object.defineProperty(window, "parent", saved);
  }
});

describe("which tool starts", () => {
  it("hostile: framed without a panel origin is the standalone picker, without a bridge", () => {
    frame(true);
    start({ client: { shortcut: "Alt+Shift+Z" } });
    expect(calls).toEqual(["mount"]);
    expect(mount).toHaveBeenCalledWith({ shortcut: "Alt+Shift+Z" });
  });

  it("hostile: a panel origin but not framed is the standalone picker (R2.3)", () => {
    frame(false);
    start({ client: {}, panelOrigin: PANEL });
    expect(calls).toEqual(["mount", "bridge"]);
    expect(startPanelOverlay).not.toHaveBeenCalled();
  });

  it("framed and given the panel's origin: the bridge and the overlay, never the picker (R2.1, R2.2)", () => {
    frame(true);
    start({ client: { screenshot: false }, panelOrigin: PANEL });
    expect(calls).toEqual(["bridge", "overlay"]);
    expect(mount).not.toHaveBeenCalled();
    expect(startBridge).toHaveBeenCalledWith({ panelOrigin: PANEL });
    expect(startPanelOverlay).toHaveBeenCalledWith({ panelOrigin: PANEL });
  });

  it("not framed and no panel: the picker as before (R2.3)", () => {
    frame(false);
    start({ client: {} });
    expect(calls).toEqual(["mount"]);
  });
});
