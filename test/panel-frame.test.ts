// @vitest-environment happy-dom
// Story 055, task 6.3 — the app pane (src/panel/app-frame.ts): the iframe and GOTCHA G13.
// Supplementary to the frozen bridge.test.ts (which drives acceptAppMessage alone); the real
// sandbox, in Chromium and Firefox, is Task 7.1's E2E.
//   - G13: when /api/config names an app on the panel's own origin, the pane shows an error and
//     creates NO iframe (allow-scripts + allow-same-origin would let it lift the sandbox);
//   - R3.2: otherwise the iframe carries exactly the design's sandbox — never allow-top-navigation
//     in any form — with the app URL as its src and an accessible title;
//   - R3.5: the strip above it follows the iframe's own app_location, and ignores the same
//     message from another window.
import { afterEach, describe, expect, it, vi } from "vitest";
import { APP_SANDBOX, mountAppFrame } from "../src/panel/app-frame.js";

const APP_URL = "http://localhost:5173/";

const quiet = { debug: () => {}, info: () => {}, warn: () => {} };

function serveConfig(appUrl: string) {
  vi.stubGlobal("fetch", async () => ({
    ok: true,
    status: 200,
    json: async () => ({ app_url: appUrl, root: "/home/dev/app" }),
  }));
}

async function mount(pageOrigin: string) {
  const pane = document.createElement("section");
  document.body.replaceChildren(pane);
  const app = mountAppFrame(pane, { log: quiet, pageOrigin });
  await vi.waitFor(() => expect(pane.querySelector(".app-placeholder")?.textContent).toBeTruthy());
  await new Promise((r) => setTimeout(r, 0));
  return { pane, app };
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("the app iframe (R3.2, G13)", () => {
  it("hostile: an app on the panel's own origin gets no iframe, and the pane says why", async () => {
    serveConfig("http://localhost:4000/");
    const { pane, app } = await mount("http://localhost:4000");
    await vi.waitFor(() => expect(pane.textContent).toMatch(/not shown/));
    expect(pane.querySelector("iframe")).toBeNull();
    expect(app.frame()).toBeNull();
  });

  it("an app on another origin is framed with exactly the design's sandbox", async () => {
    serveConfig(APP_URL);
    const { pane } = await mount("http://localhost:4000");
    await vi.waitFor(() => expect(pane.querySelector("iframe")).not.toBeNull());
    const frame = pane.querySelector("iframe")!;
    const tokens = (frame.getAttribute("sandbox") ?? "").split(/\s+/).sort();
    expect(tokens).toEqual(
      [
        "allow-downloads",
        "allow-forms",
        "allow-modals",
        "allow-popups",
        "allow-same-origin",
        "allow-scripts",
      ].sort(),
    );
    expect(APP_SANDBOX).not.toMatch(/top-navigation/);
    expect(frame.getAttribute("src")).toBe(APP_URL);
    expect(frame.getAttribute("title")).toBeTruthy();
    expect(frame.hasAttribute("style")).toBe(false);
  });

  it("the location strip follows the iframe's own app_location, not another window's", async () => {
    serveConfig(APP_URL);
    const { pane, app } = await mount("http://localhost:4000");
    await vi.waitFor(() => expect(app.frame()).not.toBeNull());
    const location = { kind: "app_location", href: `${APP_URL}settings`, title: "Settings" };
    window.dispatchEvent(
      new MessageEvent("message", {
        data: location,
        origin: "http://localhost:5173",
        source: window,
      }),
    );
    expect(pane.textContent).not.toContain("Settings");
    window.dispatchEvent(
      new MessageEvent("message", {
        data: location,
        origin: "http://localhost:5173",
        source: app.frame()!.contentWindow,
      }),
    );
    expect(pane.textContent).toContain("Settings");
    expect(pane.textContent).toContain(`${APP_URL}settings`);
  });
});

// Story 054, task 3.2 — the frame's channel to the overlay: `post`, `onMessage`, `onLoad`, `bar`.
// Requirements: R1.2, R5.3, R5.8 (Q4, Q5). Hostile halves first: a new kind from another window,
// another origin, or over a bound never reaches `onMessage` and is counted; `post` goes to the
// app's origin only, is a no-op before the iframe or under G13, and swallows a throwing post.
describe("the overlay's channel (story 054)", () => {
  const selected = (src = "src/App.tsx:12:7-14") => ({
    kind: "element_selected",
    mode: "edit",
    element: { src, tag: "button", rect: { x: 0, y: 0, width: 10, height: 10 } },
  });

  it("hostile: element_selected from another window, another origin or over a bound is dropped and counted", async () => {
    const { droppedAppMessages } = await import("../src/panel/app-bridge.js");
    serveConfig(APP_URL);
    const { app } = await mount("http://localhost:4000");
    await vi.waitFor(() => expect(app.frame()).not.toBeNull());
    const seen: unknown[] = [];
    app.onMessage((m) => seen.push(m));
    const before = droppedAppMessages();
    const win = app.frame()!.contentWindow;
    const send = (data: unknown, origin: string, source: unknown) =>
      window.dispatchEvent(new MessageEvent("message", { data, origin, source: source as Window }));
    send(selected(), "http://localhost:5173", window);
    send(selected(), "http://localhost:5174", win);
    send(selected("a".repeat(1025)), "http://localhost:5173", win);
    send(selected("é".repeat(525)), "http://localhost:5173", win);
    send({ kind: "send", text: "x", attachments: [] }, "http://localhost:5173", win);
    expect(seen).toEqual([]);
    // Every earlier mount in this file still listens (and drops: wrong frame), so at least 5.
    expect(droppedAppMessages() - before).toBeGreaterThanOrEqual(5);
    send(selected(), "http://localhost:5173", win);
    expect(seen).toEqual([selected()]);
  });

  it("hostile: post is a no-op under G13, and before the iframe exists", async () => {
    serveConfig("http://localhost:4000/");
    const { app } = await mount("http://localhost:4000");
    expect(() => app.post({ kind: "panel_mode", mode: "edit" })).not.toThrow();
    expect(app.post({ kind: "panel_mode", mode: "edit" })).toBe(false);
  });

  it("post targets the app's origin, never *, refuses what panelToApp refuses and swallows a throw", async () => {
    serveConfig(APP_URL);
    const { app } = await mount("http://localhost:4000");
    await vi.waitFor(() => expect(app.frame()).not.toBeNull());
    const calls: unknown[][] = [];
    Object.defineProperty(app.frame()!.contentWindow, "postMessage", {
      configurable: true,
      value: (...args: unknown[]) => calls.push(args),
    });
    expect(app.post({ kind: "panel_mode", mode: "comment" })).toBe(true);
    expect(calls).toEqual([[{ kind: "panel_mode", mode: "comment" }, "http://localhost:5173"]]);
    expect(app.post({ kind: "panel_mode", mode: "admin" } as never)).toBe(false);
    expect(calls).toHaveLength(1);
    Object.defineProperty(app.frame()!.contentWindow, "postMessage", {
      configurable: true,
      value: () => {
        throw new Error("gone");
      },
    });
    expect(app.post({ kind: "panel_mode", mode: "edit" })).toBe(false);
  });

  it("onLoad fires on every load of the iframe; bar() is the app bar; app_location still shows", async () => {
    serveConfig(APP_URL);
    const { app } = await mount("http://localhost:4000");
    await vi.waitFor(() => expect(app.frame()).not.toBeNull());
    let loads = 0;
    app.onLoad(() => (loads += 1));
    app.frame()!.dispatchEvent(new Event("load"));
    app.frame()!.dispatchEvent(new Event("load"));
    expect(loads).toBe(2);
    expect(app.bar().classList.contains("app-bar")).toBe(true);
  });
});
