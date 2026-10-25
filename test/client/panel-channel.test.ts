// @vitest-environment happy-dom
// Story 054, task 2.2 — the client end of the panel↔app wire (src/client/panel-channel.ts).
// Requirements: R5.2, R5.4, R2.6 (Q4, Q5).
//
// Hostile halves first (R5.2): a valid `panel_mode` is ignored, with no console line, when it
// comes from the app's own origin, another port, the opaque origin "null", the panel's origin in
// another window, or fails `panelToApp` (unknown mode, extra field, JSON string). `post` drops
// what `appToPanel` refuses (R5.4) and never throws into the page (R2.6); every post targets the
// panel's origin, never `*`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startPanelChannel } from "../../src/client/panel-channel.js";

const PANEL = "http://localhost:5199";
const parent = { postMessage: vi.fn() };
let consoleCalls = 0;
const saved = Object.getOwnPropertyDescriptor(window, "parent");

beforeEach(() => {
  parent.postMessage.mockReset();
  Object.defineProperty(window, "parent", { configurable: true, get: () => parent });
  consoleCalls = 0;
  for (const level of ["debug", "info", "warn", "error", "log"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {
      consoleCalls += 1;
    });
  }
});

afterEach(() => {
  if (saved) {
    Object.defineProperty(window, "parent", saved);
  }
  vi.restoreAllMocks();
});

function deliver(data: unknown, origin: string, source: unknown): void {
  window.dispatchEvent(new MessageEvent("message", { data, origin, source: source as Window }));
}

describe("receiving (R5.2)", () => {
  it("hostile: anything but the panel's window, origin and schema is ignored without a log line", () => {
    const onMode = vi.fn();
    const channel = startPanelChannel({ panelOrigin: PANEL, onMode });
    const edit = { kind: "panel_mode", mode: "edit" };
    deliver(edit, location.origin, parent); // the app's own origin
    deliver(edit, "http://localhost:5200", parent); // same host, another port
    deliver(edit, "null", parent);
    deliver(edit, PANEL, window); // the panel's origin, another window
    deliver(edit, PANEL, { postMessage() {} });
    deliver({ kind: "panel_mode", mode: "admin" }, PANEL, parent);
    deliver({ ...edit, send: true }, PANEL, parent);
    deliver(JSON.stringify(edit), PANEL, parent);
    deliver({ kind: "overlay_ready", protocol: 1, modes: [] }, PANEL, parent);
    expect(onMode).not.toHaveBeenCalled();
    expect(consoleCalls).toBe(0);
    channel.stop();
  });

  it("benign: the parent's valid panel_mode is delivered; after stop it is not", () => {
    const onMode = vi.fn();
    const channel = startPanelChannel({ panelOrigin: PANEL, onMode });
    deliver({ kind: "panel_mode", mode: "comment" }, PANEL, parent);
    expect(onMode).toHaveBeenCalledWith("comment");
    channel.stop();
    deliver({ kind: "panel_mode", mode: "edit" }, PANEL, parent);
    expect(onMode).toHaveBeenCalledTimes(1);
  });

  it("hostile: a throwing onMode does not throw into the page", () => {
    const channel = startPanelChannel({
      panelOrigin: PANEL,
      onMode: () => {
        throw new Error("boom");
      },
    });
    expect(() => deliver({ kind: "panel_mode", mode: "edit" }, PANEL, parent)).not.toThrow();
    expect(consoleCalls).toBe(0);
    channel.stop();
  });
});

describe("posting (R5.4, R2.6)", () => {
  it("hostile: a message appToPanel refuses is not posted", () => {
    const channel = startPanelChannel({ panelOrigin: PANEL, onMode: () => {} });
    const sent = channel.post({
      kind: "element_selected",
      mode: "edit",
      element: { src: "a".repeat(1025), tag: "p", rect: { x: 0, y: 0, width: 1, height: 1 } },
    });
    expect(sent).toBe(false);
    expect(channel.post({ kind: "send" } as never)).toBe(false);
    expect(parent.postMessage).not.toHaveBeenCalled();
    channel.stop();
  });

  it("hostile: a throwing postMessage does not throw into the page", () => {
    parent.postMessage.mockImplementation(() => {
      throw new Error("gone");
    });
    const channel = startPanelChannel({ panelOrigin: PANEL, onMode: () => {} });
    expect(() => channel.post({ kind: "selection_cleared" })).not.toThrow();
    expect(channel.post({ kind: "selection_cleared" })).toBe(false);
    expect(consoleCalls).toBe(0);
    channel.stop();
  });

  it("benign: every post targets the panel's origin, never *", () => {
    const channel = startPanelChannel({ panelOrigin: PANEL, onMode: () => {} });
    expect(channel.post({ kind: "mode_applied", mode: "edit" })).toBe(true);
    expect(channel.post({ kind: "selection_cleared" })).toBe(true);
    expect(parent.postMessage).toHaveBeenCalledTimes(2);
    for (const call of parent.postMessage.mock.calls) {
      expect(call[1]).toBe(PANEL);
    }
    channel.stop();
  });
});
