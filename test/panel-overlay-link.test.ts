// @vitest-environment happy-dom
// Story 054, task 3.3 — the state machine between the switcher and the page overlay
// (src/panel/overlay-link.ts), driven with vitest's fake timers (the FakeClock of the plan).
// Requirements: R1.4–R1.7, R4.5, R4.7, R4.9, R5.6, R6.1, R6.2 (Q4, Q5, Q15).
//
// Hostile halves first: an overlay of protocol 2 keeps Edit and Comment disabled; a
// `mode_applied` for another mode does not stop the 2 s timer; a stale `element_selected` is
// dropped; an `overlay_ready` that arrives before the iframe's `load` still counts; no log line
// carries element data; an app message never reaches the thread (only `post` and the bar exist).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppToPanel, PanelToApp } from "../src/contract-app.js";
import { ModeSwitch } from "../src/panel/mode-switch.js";
import { OverlayLink } from "../src/panel/overlay-link.js";

class FakeAppFrame {
  readonly posted: PanelToApp[] = [];
  readonly barEl = document.createElement("div");
  private messages: Array<(m: AppToPanel) => void> = [];
  private loads: Array<() => void> = [];
  post(m: PanelToApp) {
    this.posted.push(m);
    return true;
  }
  onMessage(l: (m: AppToPanel) => void) {
    this.messages.push(l);
  }
  onLoad(l: () => void) {
    this.loads.push(l);
  }
  bar() {
    return this.barEl;
  }
  say(m: AppToPanel) {
    for (const l of this.messages) {
      l(m);
    }
  }
  load() {
    for (const l of this.loads) {
      l();
    }
  }
}

type Line = Record<string, unknown>;
let frame: FakeAppFrame;
let lines: Line[];
let link: OverlayLink;
const log = {
  debug: (l: Line) => lines.push(l),
  info: (l: Line) => lines.push(l),
  warn: (l: Line) => lines.push(l),
};
const READY: AppToPanel<"overlay_ready"> = {
  kind: "overlay_ready",
  protocol: 1,
  modes: ["interact", "edit", "comment"],
};
const radio = (name: string) =>
  [...frame.barEl.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(
    (r) => r.textContent === name,
  )!;
const checked = () =>
  radio("Interact").getAttribute("aria-checked") === "true"
    ? "interact"
    : radio("Edit").getAttribute("aria-checked") === "true"
      ? "edit"
      : "comment";
const bar = () => frame.barEl.textContent ?? "";
const selected = (mode: "edit" | "comment", component?: string) =>
  ({
    kind: "element_selected",
    mode,
    element: {
      src: "src/App.tsx:20:7-22",
      ...(component === undefined ? {} : { component }),
      tag: "button",
      rect: { x: 1, y: 2, width: 3, height: 4 },
    },
  }) as const;
const events = () => lines.map((l) => l.event);

beforeEach(() => {
  vi.useFakeTimers();
  frame = new FakeAppFrame();
  lines = [];
  link = new OverlayLink({ frame, log });
  expect(link.switcher).toBeInstanceOf(ModeSwitch);
  document.body.replaceChildren(frame.barEl);
});
afterEach(() => {
  vi.useRealTimers();
});

const ready = () => {
  frame.load();
  frame.say(READY);
};

describe("readiness (R1.4, R1.5, R5.6, R6.1)", () => {
  it("hostile: protocol 2 keeps Edit and Comment disabled, says why and logs panel_overlay_protocol", () => {
    frame.load();
    frame.say({ ...READY, protocol: 2 });
    expect(radio("Edit").disabled).toBe(true);
    expect(radio("Comment").disabled).toBe(true);
    expect(bar()).toContain(
      "The page overlay is from another zeo-devtools version. Restart the dev server.",
    );
    expect(lines).toContainEqual({ event: "panel_overlay_protocol", protocol: 2 });
    vi.advanceTimersByTime(11_000);
    expect(events()).not.toContain("panel_overlay_missing");
  });

  it("hostile: an overlay_ready before the iframe's load still counts, with no R1.5 notice later", () => {
    frame.say(READY);
    frame.load();
    // The load's probe reaches the live overlay, which answers it.
    expect(frame.posted.at(-1)).toEqual({ kind: "panel_mode", mode: "interact" });
    frame.say({ kind: "mode_applied", mode: "interact" });
    vi.advanceTimersByTime(11_000);
    expect(radio("Edit").disabled).toBe(false);
    expect(bar()).not.toContain("did not load");
    expect(events()).not.toContain("panel_overlay_missing");
  });

  it("hostile (review I2): a page without overlay, then a reload whose ready comes before load", () => {
    frame.load();
    vi.advanceTimersByTime(10_001);
    expect(bar()).toContain("did not load");
    frame.say(READY); // the next page's overlay, before its load
    frame.load();
    frame.say({ kind: "mode_applied", mode: "interact" });
    vi.advanceTimersByTime(11_000);
    expect(radio("Edit").disabled).toBe(false);
    expect(bar()).not.toContain("did not load");
  });

  it("hostile (review I3): two overlay_ready in one page do not skip the next page's wait", () => {
    ready();
    frame.say(READY);
    frame.load(); // a page with no overlay
    expect(radio("Edit").disabled).toBe(true);
    vi.advanceTimersByTime(10_001);
    expect(bar()).toContain("did not load");
  });

  it("hostile (review I6): a wrong protocol stops the ack timer and clears the selection", () => {
    ready();
    radio("Edit").click();
    frame.say({ kind: "mode_applied", mode: "edit" });
    frame.say(selected("edit", "App"));
    radio("Comment").click();
    frame.say({ ...READY, protocol: 2 });
    vi.advanceTimersByTime(3_000);
    expect(bar()).toContain("another zeo-devtools version");
    expect(bar()).not.toContain("did not answer");
    expect(bar()).not.toContain("Selected:");
  });

  it("hostile (review I8): a ready spam logs one line, and an unanswered mode logs its fallback", () => {
    ready();
    for (let i = 0; i < 50; i++) {
      frame.say(READY);
      frame.say({ kind: "mode_applied", mode: "interact" });
    }
    expect(events().filter((e) => e === "panel_overlay_ready")).toHaveLength(1);
    radio("Edit").click();
    vi.advanceTimersByTime(2_001);
    expect(lines).toContainEqual({ event: "panel_overlay_no_answer", mode: "edit" });
    expect(lines.at(-1)).toEqual({ event: "panel_mode_changed", mode: "interact" });
  });

  it("hostile (review I5): after a reload in Edit, Interact shows checked and stays tabbable while waiting", () => {
    ready();
    radio("Edit").click();
    frame.say({ kind: "mode_applied", mode: "edit" });
    radio("Edit").focus();
    frame.load();
    expect(radio("Interact").getAttribute("aria-checked")).toBe("true");
    expect(radio("Interact").tabIndex).toBe(0);
    expect(document.activeElement).toBe(radio("Interact"));
    frame.say(READY);
    expect(radio("Edit").getAttribute("aria-checked")).toBe("true");
  });

  it("waiting: Edit and Comment disabled with the waiting notice, Interact usable", () => {
    expect(radio("Interact").disabled).toBe(false);
    expect(radio("Edit").disabled).toBe(true);
    expect(bar()).toContain("Waiting for the page overlay…");
  });

  it("10 s after load without overlay_ready: the R1.5 notice and panel_overlay_missing", () => {
    frame.load();
    vi.advanceTimersByTime(9_999);
    expect(events()).not.toContain("panel_overlay_missing");
    vi.advanceTimersByTime(2);
    expect(bar()).toContain(
      "The page overlay did not load. Is zeo() in this app's Vite or Astro config?",
    );
    expect(lines).toContainEqual({ event: "panel_overlay_missing" });
    expect(radio("Edit").disabled).toBe(true);
  });

  it("ready enables all, logs panel_overlay_ready and posts the current mode (R1.6)", () => {
    ready();
    expect(radio("Edit").disabled).toBe(false);
    expect(radio("Comment").disabled).toBe(false);
    expect(bar()).not.toContain("Waiting");
    expect(lines).toContainEqual({ event: "panel_overlay_ready", protocol: 1 });
    expect(frame.posted.at(-1)).toEqual({ kind: "panel_mode", mode: "interact" });
  });

  it("after a reload, the new overlay_ready re-posts the current mode (R1.6)", () => {
    ready();
    radio("Comment").click();
    frame.say({ kind: "mode_applied", mode: "comment" });
    frame.load();
    expect(bar()).toContain("Waiting");
    frame.say(READY);
    expect(frame.posted.at(-1)).toEqual({ kind: "panel_mode", mode: "comment" });
    expect(checked()).toBe("comment");
  });
});

describe("choosing and acknowledgement (R1.2, R1.7, R6.1)", () => {
  it("choosing posts panel_mode and logs panel_mode_changed with the mode only", () => {
    ready();
    radio("Edit").click();
    expect(frame.posted.at(-1)).toEqual({ kind: "panel_mode", mode: "edit" });
    expect(lines).toContainEqual({ event: "panel_mode_changed", mode: "edit" });
    expect(checked()).toBe("edit");
  });

  it("hostile: a mode_applied for another mode does not stop the 2 s timer", () => {
    ready();
    frame.say({ kind: "mode_applied", mode: "interact" });
    radio("Edit").click();
    frame.say({ kind: "mode_applied", mode: "comment" });
    vi.advanceTimersByTime(2_001);
    expect(checked()).toBe("interact");
    expect(bar()).toContain("The page overlay did not answer.");
    expect(frame.posted.at(-1)).toEqual({ kind: "panel_mode", mode: "interact" });
  });

  it("a matching mode_applied keeps the mode past 2 s", () => {
    ready();
    radio("Edit").click();
    frame.say({ kind: "mode_applied", mode: "edit" });
    vi.advanceTimersByTime(5_000);
    expect(checked()).toBe("edit");
    expect(bar()).not.toContain("did not answer");
  });
});

describe("selection (R4.5, R4.7, R4.8)", () => {
  it("hostile: an element_selected for another mode is stale and dropped", () => {
    ready();
    radio("Comment").click();
    frame.say(selected("edit", "App"));
    expect(bar()).not.toContain("Selected:");
  });

  it("shows Selected: <component> · <file>:<line>, the tag name without a component", () => {
    ready();
    radio("Edit").click();
    frame.say(selected("edit", "App"));
    expect(bar()).toContain("Selected: App · src/App.tsx:20");
    frame.say(selected("edit"));
    expect(bar()).toContain("Selected: button · src/App.tsx:20");
  });

  it("selection_cleared and a mode change clear the line", () => {
    ready();
    radio("Edit").click();
    frame.say(selected("edit", "App"));
    frame.say({ kind: "selection_cleared" });
    expect(bar()).not.toContain("Selected:");
    frame.say(selected("edit", "App"));
    radio("Comment").click();
    expect(bar()).not.toContain("Selected:");
  });

  it("hostile: no selection while not ready, nor in Interact", () => {
    frame.say(selected("edit", "App"));
    expect(bar()).not.toContain("Selected:");
  });
});

describe("server stopped (R1.8) and logs (R6.2, R4.9)", () => {
  it("serverStopped selects Interact, posts it and disables the whole switcher", () => {
    ready();
    radio("Edit").click();
    link.serverStopped();
    expect(checked()).toBe("interact");
    expect(frame.posted.at(-1)).toEqual({ kind: "panel_mode", mode: "interact" });
    expect([radio("Interact"), radio("Edit"), radio("Comment")].every((r) => r.disabled)).toBe(
      true,
    );
    frame.say(READY);
    expect(radio("Edit").disabled).toBe(true);
  });

  it("serverBack (review I4) makes the switcher usable again", () => {
    ready();
    link.serverStopped();
    link.serverBack();
    expect(radio("Interact").disabled).toBe(false);
    expect(radio("Edit").disabled).toBe(false);
  });

  it("hostile: no log line carries element data or anything but event and mode/protocol", () => {
    ready();
    radio("Edit").click();
    frame.say(selected("edit", "App"));
    frame.load();
    vi.advanceTimersByTime(11_000);
    for (const line of lines) {
      for (const key of Object.keys(line)) {
        expect(["event", "mode", "protocol"], JSON.stringify(line)).toContain(key);
      }
    }
    expect(JSON.stringify(lines)).not.toMatch(/App\.tsx|button|"App"/);
  });
});
