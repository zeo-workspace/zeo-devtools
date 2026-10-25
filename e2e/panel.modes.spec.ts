// Story 054, task 4.1 — E2E: panel modes in real Chromium and Firefox (both Playwright projects),
// against the v2 fake Zeo (test/helpers/fake-zeo-v2.ts), with the fixture app
// (`test/fixtures/app`) served by an in-process `vite dev` running `zeo()` and framed by the panel.
// Requirements: R1.1, R1.2, R1.6, R2.1, R2.2, R2.3, R3.1, R4.1, R4.2, R4.3, R4.4, R4.5, R4.6,
// R4.7, R4.8, R4.9 (Q13) and the success metrics "overlay_ready within 1 s of the iframe's load",
// "0 clicks lost in Interact" and "0 clicks leaked in Edit and Comment". Hostile app scripts,
// missing overlay, protocol mismatch and server stop are e2e/panel.modes-hostile.spec.ts; the
// switcher's accessibility is e2e/panel.modes.a11y.spec.ts.
//
// Observation only, never steering: an init script (every frame) reopens shadow roots so the
// overlay's own text is readable — as e2e/picker.spec.ts does — and records, on the panel page,
// every message from the app's origin (`__zeoWire`), the iframe's first `load` and the first
// `overlay_ready`; in the app frame, every message it receives (`__fromPanel`).
//
// Hostile halves first:
//   - Interact must cancel nothing: five plain (non-forced) clicks move the counter five times,
//     and Alt+Shift+Z in the frame does not arm a picker that would swallow the next one;
//   - Edit must leak nothing: click and double-click leave the counter where it was;
//   - twins (wrongly collapsed): two list items share one `data-zeo-src`; selecting one then the
//     other posts two DIFFERENT elements, not the first twice;
//   - converse (wrongly split): the same element selected in Edit and in Comment shows one line;
//   - outside the panel, the standalone picker of story 033 is still there.
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Frame, type Page } from "@playwright/test";
import react from "@vitejs/plugin-react";
import { createServer, type ViteDevServer } from "vite";
import { zeo } from "../src/index.js";
import {
  startFakeZeoV2,
  threadInfo,
  type FakeZeoV2,
  type Msg,
  type V2Conn,
} from "../test/helpers/fake-zeo-v2.js";

const ROOT = fileURLToPath(new URL("../test/fixtures/app", import.meta.url));
const APP_SOURCE = readFileSync(join(ROOT, "src/App.tsx"), "utf8").split("\n");
const lineOf = (marker: string) => {
  const i = APP_SOURCE.findIndex((l) => l.includes(marker));
  if (i < 0) {
    throw new Error(`marker not in fixture: ${marker}`);
  }
  return i + 1;
};
const SAVE_LINE = lineOf('id="save"');
const ITEM_LINE = lineOf("<li key={n}");
const NO_SOURCE = "This element has no source in this project";

let fake: FakeZeoV2;
let server: ViteDevServer;
let appUrl: string;
let appOrigin: string;
let panelUrl: string;

type Wire = Array<Record<string, unknown> & { kind?: string; mode?: string }>;

function respond(conn: V2Conn, msg: Msg) {
  if ((conn.hello?.client as { kind?: string } | undefined)?.kind !== "panel") {
    return;
  }
  const id = typeof msg.id === "string" ? msg.id : "r";
  if (msg.kind === "hello") {
    conn.send({ v: 2, kind: "project_open" });
  } else if (msg.kind === "list_threads") {
    conn.send({ v: 2, kind: "threads", id, items: [threadInfo("t-1", "Devtools thread", ROOT)] });
  }
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  fake = await startFakeZeoV2();
  fake.onLine = respond;
  process.env.ZEO_DEVTOOLS_SOCKET = fake.path;
  server = await createServer({
    root: ROOT,
    configFile: false,
    logLevel: "silent",
    plugins: [react(), zeo()],
    server: { host: "127.0.0.1", port: 0, strictPort: false },
  });
  await server.listen();
  appUrl = `http://127.0.0.1:${(server.httpServer!.address() as AddressInfo).port}/`;
  appOrigin = new URL(appUrl).origin;
  const announce = await fake.waitForConn(
    (c) => (c.hello?.client as { kind?: string } | undefined)?.kind === "dev_server",
    10_000,
  );
  panelUrl = (announce.hello!.client as { panel_url: string }).panel_url;
});

test.afterAll(async () => {
  await server?.close();
  await fake?.dispose();
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript((origin: string) => {
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init: ShadowRootInit) {
      return attach.call(this, { ...init, mode: "open" });
    };
    const w = window as unknown as Record<string, unknown>;
    if (window.top === window) {
      const wire: unknown[] = [];
      w.__zeoWire = wire;
      window.addEventListener(
        "message",
        (e) => {
          if (e.origin !== origin) {
            return;
          }
          wire.push(e.data);
          if ((e.data as { kind?: string } | null)?.kind === "overlay_ready") {
            w.__readyAt ??= performance.now();
          }
        },
        true,
      );
      document.addEventListener(
        "load",
        (e) => {
          if ((e.target as Element | null)?.tagName === "IFRAME") {
            w.__iframeLoadAt ??= performance.now();
          }
        },
        true,
      );
    } else {
      const got: unknown[] = [];
      w.__fromPanel = got;
      window.addEventListener("message", (e) => got.push({ origin: e.origin, data: e.data }), true);
    }
  }, appOrigin);
});

// ---- helpers -------------------------------------------------------------------------------

const radio = (page: Page, name: string) => page.getByRole("radio", { name, exact: true });
const selectedLine = (page: Page) => page.getByText(/^Selected: /);
const wire = (page: Page) =>
  page.evaluate(() => (window as unknown as { __zeoWire: Wire }).__zeoWire);
const selections = async (page: Page) =>
  (await wire(page)).filter((m) => m?.kind === "element_selected");
const counter = (frame: Frame) => frame.locator("#clicks");
const zeoLines = () => JSON.stringify(fake.conns.map((c) => c.lines));

async function appFrame(page: Page): Promise<Frame> {
  await expect
    .poll(() => page.frames().some((f) => f.url().startsWith(appOrigin)), { timeout: 10_000 })
    .toBe(true);
  const frame = page.frames().find((f) => f.url().startsWith(appOrigin))!;
  await expect(frame.locator("#ready")).toHaveText("Fixture app ready");
  return frame;
}

/** Opens the panel and waits for the overlay to be live (Edit enabled), touching nothing. */
async function openLive(page: Page): Promise<Frame> {
  await page.goto(panelUrl);
  await expect(page.getByRole("radiogroup")).toBeVisible();
  const frame = await appFrame(page);
  await expect(radio(page, "Edit")).toBeEnabled({ timeout: 10_000 });
  return frame;
}

/** Chooses a mode on the switcher and waits for the overlay's acknowledgement. */
async function choose(page: Page, name: "Interact" | "Edit" | "Comment") {
  const mode = name.toLowerCase();
  const acks = (await wire(page)).filter((m) => m?.kind === "mode_applied").length;
  await radio(page, name).click();
  await expect(radio(page, name)).toHaveAttribute("aria-checked", "true");
  await expect
    .poll(async () =>
      (await wire(page))
        .filter((m) => m?.kind === "mode_applied")
        .slice(acks)
        .some((m) => m.mode === mode),
    )
    .toBe(true);
}

const pick = (frame: Frame, selector: string) => frame.locator(selector).click({ force: true });

// ---- the overlay is live on open (R1.1, R2.1) ------------------------------------------------

test("on open the overlay reports within 1 s of the iframe's load, with no shortcut or button", async ({
  page,
}) => {
  await page.goto(panelUrl);
  const group = page.getByRole("region", { name: "App" }).getByRole("radiogroup");
  await expect(group).toBeVisible();
  await expect(radio(page, "Interact")).toHaveAttribute("aria-checked", "true");
  await appFrame(page);
  await expect(radio(page, "Edit")).toBeEnabled({ timeout: 10_000 });
  await expect(radio(page, "Comment")).toBeEnabled();
  const t = await page.evaluate(() => {
    const w = window as unknown as { __readyAt?: number; __iframeLoadAt?: number };
    return { ready: w.__readyAt, load: w.__iframeLoadAt };
  });
  expect(t.load, "the iframe's load was seen").toBeDefined();
  expect(t.ready, "overlay_ready was seen").toBeDefined();
  expect(t.ready! - t.load!, "overlay_ready within 1 s of the iframe's load").toBeLessThan(1000);
  await expect(radio(page, "Interact")).toHaveAttribute("aria-checked", "true");
});

// ---- Interact (R2.2, R3.1) -------------------------------------------------------------------

test("hostile: Interact loses no click, draws nothing, and the frame has no standalone picker", async ({
  page,
}) => {
  const frame = await openLive(page);
  await expect(frame.getByRole("button", { name: /zeo|pick/i })).toHaveCount(0);
  for (let i = 1; i <= 5; i++) {
    await frame.locator("#save").click();
  }
  await expect(counter(frame)).toHaveText("5");
  await frame.locator("#save").hover();
  await expect(frame.getByText(new RegExp(`src/App\\.tsx:${SAVE_LINE}`))).toHaveCount(0);
  // 033's shortcut would arm a picker that swallows the next click; inside the panel it is absent.
  await frame.locator("#save").press("Alt+Shift+Z");
  await frame.locator("#save").click();
  await expect(counter(frame)).toHaveText("6");
  expect(await selections(page)).toEqual([]);
});

// ---- Edit and Comment (R1.2, R4.1–R4.8) ------------------------------------------------------

test("hostile: Edit keeps clicks and double-clicks from the app, highlights, and shows the selection", async ({
  page,
}) => {
  const frame = await openLive(page);
  await choose(page, "Edit");
  const fromPanel = await frame.evaluate(
    () => (window as unknown as { __fromPanel: unknown[] }).__fromPanel,
  );
  expect(fromPanel).toContainEqual({
    origin: new URL(panelUrl).origin,
    data: { kind: "panel_mode", mode: "edit" },
  });

  await frame.locator("#save").hover({ force: true });
  await expect(frame.getByText(new RegExp(`src/App\\.tsx:${SAVE_LINE}\\b`))).toBeVisible();
  await pick(frame, "#save");
  await frame.locator("#save").dblclick({ force: true });
  await expect(selectedLine(page)).toHaveText(`Selected: App · src/App.tsx:${SAVE_LINE}`);
  await expect(counter(frame), "0 clicks leaked").toHaveText("0");

  const last = (await selections(page)).at(-1)!;
  expect(last.mode).toBe("edit");
  const element = last.element as Record<string, unknown>;
  expect(String(element.src)).toMatch(new RegExp(`^src/App\\.tsx:${SAVE_LINE}:`));
  expect(element.component).toBe("App");
  expect(String(element.tag).toLowerCase()).toBe("button");
  // R4.9 and assumption A3: the selection went to the panel only, never to Zeo.
  expect(zeoLines()).not.toContain("App.tsx");
});

test("hostile twins: two list items sharing one source are two selections", async ({ page }) => {
  const frame = await openLive(page);
  await choose(page, "Edit");
  await pick(frame, "#item-3");
  await expect(selectedLine(page)).toHaveText(`Selected: App · src/App.tsx:${ITEM_LINE}`);
  await pick(frame, "#item-7");
  await expect.poll(async () => (await selections(page)).length).toBe(2);
  const [first, second] = await selections(page);
  expect((first!.element as { src: unknown }).src).toBe((second!.element as { src: unknown }).src);
  expect(JSON.stringify(second!.element), "the second selection is item 7, not item 3").not.toBe(
    JSON.stringify(first!.element),
  );
});

test("an untagged element: the overlay says it has no source, and nothing is posted (R4.4)", async ({
  page,
}) => {
  const frame = await openLive(page);
  await choose(page, "Edit");
  await pick(frame, "#static-banner");
  await expect(frame.getByText(NO_SOURCE)).toBeVisible();
  await page.waitForTimeout(300);
  expect(await selections(page)).toEqual([]);
  await expect(selectedLine(page)).toHaveCount(0);
});

test("Escape clears the selection on both sides; with nothing selected it reaches the app (R4.7)", async ({
  page,
}) => {
  const frame = await openLive(page);
  await frame.evaluate(() => {
    const w = window as unknown as { __escapes: number };
    w.__escapes = 0;
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        w.__escapes += 1;
      }
    });
  });
  const escapes = () =>
    frame.evaluate(() => (window as unknown as { __escapes: number }).__escapes);
  await choose(page, "Edit");
  await pick(frame, "#save");
  await expect(selectedLine(page)).toBeVisible();
  await frame.locator("#save").press("Escape");
  await expect(selectedLine(page)).toHaveCount(0);
  expect((await wire(page)).some((m) => m?.kind === "selection_cleared")).toBe(true);
  expect(await escapes(), "the Escape that cleared the selection is the overlay's").toBe(0);
  await frame.locator("#save").press("Escape");
  await expect.poll(escapes, { message: "with nothing selected, Escape is the app's" }).toBe(1);
});

test("Comment selects the same way; a mode change clears the selection (R4.8)", async ({
  page,
}) => {
  const frame = await openLive(page);
  await choose(page, "Edit");
  await pick(frame, "#save");
  const line = `Selected: App · src/App.tsx:${SAVE_LINE}`;
  await expect(selectedLine(page)).toHaveText(line);
  await choose(page, "Comment");
  await expect(selectedLine(page)).toHaveCount(0);
  await pick(frame, "#save");
  await expect(selectedLine(page), "the same element, the same line").toHaveText(line);
  await expect(counter(frame)).toHaveText("0");
  expect((await selections(page)).at(-1)!.mode).toBe("comment");
});

test("the mode survives a reload of the iframe (R1.6), and Interact passes clicks again (R3.1)", async ({
  page,
}) => {
  let frame = await openLive(page);
  await choose(page, "Comment");
  // Reloaded from a task, so the evaluate returns before its context goes away.
  await frame.evaluate(() => void setTimeout(() => location.reload(), 0));
  await expect
    .poll(async () => (await wire(page)).filter((m) => m?.kind === "overlay_ready").length, {
      timeout: 10_000,
    })
    .toBeGreaterThanOrEqual(2);
  frame = await appFrame(page);
  await expect
    .poll(
      () =>
        frame.evaluate(() =>
          (window as unknown as { __fromPanel: Array<{ data: unknown }> }).__fromPanel.map(
            (m) => m.data,
          ),
        ),
      { message: "the reloaded page was told the current mode" },
    )
    .toContainEqual({ kind: "panel_mode", mode: "comment" });
  await expect(radio(page, "Comment")).toHaveAttribute("aria-checked", "true");
  await pick(frame, "#save");
  await expect(selectedLine(page)).toHaveText(`Selected: App · src/App.tsx:${SAVE_LINE}`);
  await expect(counter(frame)).toHaveText("0");

  await choose(page, "Interact");
  await expect(selectedLine(page)).toHaveCount(0);
  for (let i = 1; i <= 3; i++) {
    await frame.locator("#save").click();
  }
  await expect(counter(frame), "0 clicks lost").toHaveText("3");
});

// ---- outside the panel (R2.3) ----------------------------------------------------------------

test("outside the panel the standalone picker of story 033 is unchanged", async ({ page }) => {
  await page.goto(appUrl);
  await expect(page.locator("#ready")).toHaveText("Fixture app ready");
  await expect(page.locator("html[data-zeo-devtools]")).toBeAttached();
  await expect(page.getByRole("button", { name: /zeo|pick/i })).toBeVisible();
  await page.keyboard.press("Alt+Shift+Z");
  await page.locator("#save").hover();
  await expect(page.getByText(new RegExp(`src/App\\.tsx:${SAVE_LINE}`)).first()).toBeVisible();
});
