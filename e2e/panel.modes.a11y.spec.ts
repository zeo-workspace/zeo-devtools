// Story 054, task 4.3 (Q17) — accessibility of the mode switcher in Chromium: an axe
// run reports no serious or critical violation with the switcher present (waiting, ready, and
// Edit with a selection shown), and the switcher is operable by keyboard alone as a WAI-ARIA radio
// group (R1.3): Tab reaches it on the checked option, the arrow keys move AND select, wrapping at
// the ends, and the selected option carries `aria-checked="true"`. Kept beside the page-wide axe
// run of e2e/panel.a11y.spec.ts (story 055), which keeps scanning the whole panel unchanged.
//
// Hostile halves first:
//   - roving tabindex: after Tab lands on the group, the next Tab LEAVES it — three tab stops
//     (every radio focusable) would pass an axe run and still fail the pattern;
//   - disabled options are not selectable by the arrows while the overlay has not reported
//     (R1.4): with the plugin's client module answered empty, ArrowRight from Interact checks
//     neither Edit nor Comment;
//   - a keyboard choice is a real choice: Edit chosen by arrows reaches the app, whose click
//     counter then does not move.
import AxeBuilder from "@axe-core/playwright";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { expect, test, type Frame, type Page } from "@playwright/test";
import react from "@vitejs/plugin-react";
import { createServer, type ViteDevServer } from "vite";
import { zeo } from "../src/index.js";
import {
  startFakeZeoV2,
  type FakeZeoV2,
  type Msg,
  type V2Conn,
} from "../test/helpers/fake-zeo-v2.js";

const ROOT = fileURLToPath(new URL("../test/fixtures/app", import.meta.url));
const MODES = ["Interact", "Edit", "Comment"] as const;

let fake: FakeZeoV2;
let server: ViteDevServer;
let appOrigin: string;
let panelUrl: string;

function respond(conn: V2Conn, msg: Msg) {
  if ((conn.hello?.client as { kind?: string } | undefined)?.kind !== "panel") {
    return;
  }
  if (msg.kind === "hello") {
    conn.send({ v: 2, kind: "project_open" });
  } else if (msg.kind === "list_threads") {
    conn.send({ v: 2, kind: "threads", id: typeof msg.id === "string" ? msg.id : "r", items: [] });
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
  appOrigin = `http://127.0.0.1:${(server.httpServer!.address() as AddressInfo).port}`;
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

async function seriousViolations(page: Page) {
  // The app inside the iframe is the operator's code, not the panel: axe checks the panel only.
  const result = await new AxeBuilder({ page }).exclude("iframe").analyze();
  type Violation = { id: string; impact?: string | null; nodes: Array<{ target: unknown[] }> };
  return (result.violations as Violation[])
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

const radio = (page: Page, name: string) => page.getByRole("radio", { name, exact: true });

async function appFrame(page: Page): Promise<Frame> {
  await expect
    .poll(() => page.frames().some((f) => f.url().startsWith(appOrigin)), { timeout: 10_000 })
    .toBe(true);
  const frame = page.frames().find((f) => f.url().startsWith(appOrigin))!;
  await expect(frame.locator("#ready")).toHaveText("Fixture app ready");
  return frame;
}

/** The focused element's role and accessible name, or null outside the panel's controls. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body || el.tagName === "IFRAME") {
      return null;
    }
    return {
      role: el.getAttribute("role"),
      name: (el.getAttribute("aria-label") ?? el.textContent ?? "").trim(),
    };
  });

/** Walks Tab from the top of the page until a radio has focus; returns its name. */
async function tabToGroup(page: Page, browserName: string): Promise<string> {
  await page.locator("body").focus();
  const key = browserName === "webkit" ? "Alt+Tab" : "Tab";
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press(key);
    const f = await focused(page);
    if (f?.role === "radio") {
      return f.name;
    }
  }
  throw new Error("Tab never reached the mode switcher");
}

/** The names of the options whose aria-checked is "true". */
const checked = async (page: Page) => {
  const out: string[] = [];
  for (const m of MODES) {
    if ((await radio(page, m).getAttribute("aria-checked")) === "true") {
      out.push(m);
    }
  }
  return out;
};

test("no serious or critical axe violation with the switcher: waiting, ready, Edit with a selection", async ({
  page,
}) => {
  await page.route(
    (url) => url.origin === appOrigin && url.pathname.startsWith("/@zeo-devtools/client"),
    (route) => route.fulfill({ contentType: "text/javascript", body: "export {};" }),
  );
  await page.goto(panelUrl);
  await appFrame(page);
  await expect(radio(page, "Edit")).toBeDisabled();
  expect(await seriousViolations(page), "waiting").toEqual([]);

  await page.unrouteAll();
  await page.goto(panelUrl);
  const frame = await appFrame(page);
  await expect(radio(page, "Edit")).toBeEnabled({ timeout: 10_000 });
  expect(await seriousViolations(page), "ready").toEqual([]);

  await radio(page, "Edit").click();
  await expect(radio(page, "Edit")).toHaveAttribute("aria-checked", "true");
  // Setup (story 054 run): the switcher marks Edit at once, while panel_mode still travels to the
  // iframe; a click in the same millisecond lands in Interact. Give the post its round trip.
  await page.waitForTimeout(300);
  await frame.locator("#save").click({ force: true });
  await expect(page.getByText(/^Selected: /)).toBeVisible();
  expect(await seriousViolations(page), "Edit with a selection").toEqual([]);
});

test("hostile: keyboard alone — one tab stop, arrows move and select and wrap", async ({
  page,
  browserName,
}) => {
  await page.goto(panelUrl);
  const frame = await appFrame(page);
  await expect(radio(page, "Edit")).toBeEnabled({ timeout: 10_000 });

  expect(await tabToGroup(page, browserName), "Tab lands on the checked option").toBe("Interact");
  const steps: Array<[string, string]> = [
    ["ArrowRight", "Edit"],
    ["ArrowDown", "Comment"],
    ["ArrowRight", "Interact"], // wraps from the last to the first
    ["ArrowLeft", "Comment"], // wraps from the first to the last
    ["ArrowUp", "Edit"],
  ];
  for (const [key, want] of steps) {
    await page.keyboard.press(key);
    expect(await focused(page), `${key} moves focus to ${want}`).toEqual({
      role: "radio",
      name: want,
    });
    expect(await checked(page), `${key} selects ${want}, and only it`).toEqual([want]);
  }

  // A keyboard choice is a real one: the app is now in Edit and keeps the click.
  // Setup (fix round 1, 6.4): five panel_mode posts are still travelling; a click before the last
  // one lands in the previous mode and its selection is dropped as stale (4 of 10 repeats).
  await page.waitForTimeout(300);
  await frame.locator("#save").click({ force: true });
  await expect(page.getByText(/^Selected: /)).toBeVisible();
  await expect(frame.locator("#clicks")).toHaveText("0");

  // Roving tabindex: the next Tab leaves the group instead of visiting the other options.
  await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
  expect((await focused(page))?.role ?? "outside", "Tab leaves the radio group").not.toBe("radio");
});

test("hostile: while the overlay has not reported, the arrows cannot select Edit or Comment", async ({
  page,
  browserName,
}) => {
  await page.route(
    (url) => url.origin === appOrigin && url.pathname.startsWith("/@zeo-devtools/client"),
    (route) => route.fulfill({ contentType: "text/javascript", body: "export {};" }),
  );
  await page.goto(panelUrl);
  await appFrame(page);
  await expect(radio(page, "Edit")).toBeDisabled();
  expect(await tabToGroup(page, browserName)).toBe("Interact");
  for (const key of ["ArrowRight", "ArrowDown", "ArrowLeft"]) {
    await page.keyboard.press(key);
    expect(await checked(page), `${key} with Edit and Comment disabled`).toEqual(["Interact"]);
  }
});
