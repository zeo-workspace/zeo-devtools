// Story 054, task 1.2 — the panel↔app contract (src/contract-app.ts): the modes, the protocol
// number and the kinds both directions carry. Requirements: R5.1, R5.4, R5.5, R5.7 (Q3, Q5).
//
// Hostile halves first:
//   - bounds count what R5.4 names: `src` in UTF-8 bytes (530 `é` are 1050 bytes and fail although
//     they are fewer than 1024 characters), `component` in code points (200 emoji pass although
//     they are 400 UTF-16 units), `tag` in characters;
//   - a rectangle's size is finite and non-negative; its position may be negative (scrolled away);
//   - nothing the app can post is a thread action (R5.7), and the panel can only post a mode.
import { describe, expect, it } from "vitest";
import * as contractApp from "../src/contract-app.js";
import * as contractV2 from "../src/contract-v2.js";
import {
  APP_PROTOCOL,
  appToPanel,
  MAX_ELEMENT_COMPONENT_CHARS,
  MAX_ELEMENT_SRC_BYTES,
  MAX_ELEMENT_TAG_CHARS,
  PANEL_MODES,
  panelToApp,
} from "../src/contract-app.js";

const accepts = (schema: { safeParse(v: unknown): { success: boolean } }, v: unknown) =>
  schema.safeParse(v).success;

const element = (over: Record<string, unknown> = {}) => ({
  src: "src/App.tsx:12:7-14",
  component: "App",
  tag: "button",
  rect: { x: 10, y: 20, width: 100, height: 30 },
  ...over,
});
const selected = (el: Record<string, unknown>, mode = "edit") => ({
  kind: "element_selected",
  mode,
  element: el,
});

describe("bounds of element_selected (R5.4)", () => {
  it("hostile: src over 1024 UTF-8 bytes is refused, in ASCII and in two-byte text", () => {
    expect(accepts(appToPanel, selected(element({ src: "a".repeat(1025) })))).toBe(false);
    const twoByte = "é".repeat(530);
    expect(twoByte.length).toBeLessThan(1024);
    expect(accepts(appToPanel, selected(element({ src: twoByte })))).toBe(false);
  });

  it("benign: exactly 1024 bytes is accepted", () => {
    expect(MAX_ELEMENT_SRC_BYTES).toBe(1024);
    expect(accepts(appToPanel, selected(element({ src: "a".repeat(1024) })))).toBe(true);
    expect(accepts(appToPanel, selected(element({ src: "é".repeat(512) })))).toBe(true);
  });

  it("hostile: component of 257 code points is refused; 200 emoji are accepted", () => {
    expect(MAX_ELEMENT_COMPONENT_CHARS).toBe(256);
    expect(accepts(appToPanel, selected(element({ component: "c".repeat(257) })))).toBe(false);
    expect(accepts(appToPanel, selected(element({ component: "😀".repeat(200) })))).toBe(true);
  });

  it("hostile: tag of 65 characters is refused; 64 is accepted", () => {
    expect(MAX_ELEMENT_TAG_CHARS).toBe(64);
    expect(accepts(appToPanel, selected(element({ tag: "t".repeat(65) })))).toBe(false);
    expect(accepts(appToPanel, selected(element({ tag: "t".repeat(64) })))).toBe(true);
  });

  it("hostile: a negative, NaN or Infinity size is refused; a negative position is accepted", () => {
    const rect = (r: Record<string, number>) =>
      element({ rect: { x: 0, y: 0, width: 1, height: 1, ...r } });
    const bads: Array<Record<string, number>> = [
      { width: -1 },
      { height: -0.5 },
      { width: Number.NaN },
      { height: Number.POSITIVE_INFINITY },
      { x: Number.NaN },
      { y: Number.NEGATIVE_INFINITY },
    ];
    for (const bad of bads) {
      expect(accepts(appToPanel, selected(rect(bad))), JSON.stringify(bad)).toBe(false);
    }
    expect(accepts(appToPanel, selected(rect({ x: -40, y: -900 })))).toBe(true);
  });

  it("the component is optional, and a lone surrogate in src is refused", () => {
    const bare: Record<string, unknown> = element();
    delete bare.component;
    expect(accepts(appToPanel, selected(bare))).toBe(true);
    expect(accepts(appToPanel, selected(element({ src: "src/\uD800.tsx:1:1-1" })))).toBe(false);
  });
});

describe("the kinds of each direction (R5.1, R5.7)", () => {
  it("hostile: unknown mode, extra field and a JSON string are refused", () => {
    expect(accepts(panelToApp, { kind: "panel_mode", mode: "admin" })).toBe(false);
    expect(accepts(panelToApp, { kind: "panel_mode", mode: "edit", send: true })).toBe(false);
    expect(accepts(panelToApp, JSON.stringify({ kind: "panel_mode", mode: "edit" }))).toBe(false);
    expect(accepts(appToPanel, { ...selected(element()), text: "send this" })).toBe(false);
    expect(accepts(appToPanel, selected(element({ extra: 1 })))).toBe(false);
    expect(accepts(appToPanel, selected(element(), "interact"))).toBe(false);
  });

  it("hostile: panelToApp accepts only panel_mode", () => {
    for (const m of [
      { kind: "overlay_ready", protocol: 1, modes: [...PANEL_MODES] },
      { kind: "mode_applied", mode: "edit" },
      { kind: "selection_cleared" },
      { kind: "app_location", href: "http://localhost:5173/", title: "" },
    ]) {
      expect(accepts(panelToApp, m), JSON.stringify(m)).toBe(false);
    }
    for (const mode of PANEL_MODES) {
      expect(accepts(panelToApp, { kind: "panel_mode", mode })).toBe(true);
    }
  });

  it("hostile: no thread action is an app→panel kind (R5.7)", () => {
    for (const kind of ["send", "cancel", "authorize", "subscribe", "create_thread"]) {
      expect(accepts(appToPanel, { kind }), kind).toBe(false);
      expect(accepts(appToPanel, { kind, text: "x", attachments: [] }), kind).toBe(false);
    }
  });

  it("benign: each app→panel kind is accepted", () => {
    expect(
      accepts(appToPanel, { kind: "overlay_ready", protocol: 1, modes: [...PANEL_MODES] }),
    ).toBe(true);
    expect(accepts(appToPanel, { kind: "mode_applied", mode: "interact" })).toBe(true);
    expect(accepts(appToPanel, selected(element(), "comment"))).toBe(true);
    expect(accepts(appToPanel, { kind: "selection_cleared" })).toBe(true);
    expect(
      accepts(appToPanel, { kind: "app_location", href: "http://localhost:5173/a", title: "A" }),
    ).toBe(true);
  });

  it("an overlay_ready of another protocol still parses, so the panel can say so (R5.6)", () => {
    expect(
      accepts(appToPanel, { kind: "overlay_ready", protocol: 99, modes: [...PANEL_MODES] }),
    ).toBe(true);
    expect(accepts(appToPanel, { kind: "overlay_ready", protocol: 1.5, modes: [] })).toBe(false);
  });
});

describe("one list of modes and a protocol number (R5.5)", () => {
  it("PANEL_MODES is interact, edit, comment and APP_PROTOCOL is 1", () => {
    expect(PANEL_MODES).toEqual(["interact", "edit", "comment"]);
    expect(APP_PROTOCOL).toBe(1);
  });

  it("app_location is the same schema through contract-v2, so every old import keeps working", () => {
    expect(contractV2.appToPanel).toBe(contractApp.appToPanel);
    expect(contractV2.MAX_APP_HREF_BYTES).toBe(2048);
    expect(contractV2.MAX_APP_TITLE_CHARS).toBe(512);
    const parsed = contractV2.parseAppToPanel({ kind: "mode_applied", mode: "edit" });
    expect(parsed.ok).toBe(true);
    expect(contractV2.parseAppToPanel({ kind: "send" }).ok).toBe(false);
  });
});
