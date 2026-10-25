// Story 054, task 4.2 — E2E: the panel modes against a hostile app, a missing overlay, an overlay
// from another version, an overlay that never answers, and a dev server that stops — in real
// Chromium and Firefox, against the v2 fake Zeo and the fixture app served by an in-process
// `vite dev` running `zeo()`. Requirements: R1.4, R1.5, R1.7, R1.8, R4.5, R4.9, R5.3, R5.4, R5.6,
// R5.7, R5.8, R6.1, R6.2 (Q13) and the success metric "no message an app script can post changes
// the panel's thread".
//
// How each condition is made, without any hook in the code under test:
//   - a hostile app: code evaluated inside the app's frame (and in a frame nested inside it), as
//     e2e/panel.spec.ts does;
//   - a missing overlay: the plugin's client module (`/@zeo-devtools/client`, the URL the plugin
//     injects) answered with an empty module — the app itself still runs;
//   - another version: the app's copy of the contract served with `APP_PROTOCOL` rewritten to 99;
//     the panel's own bundle, from the panel's origin, is untouched;
//   - an overlay that never answers: an init script in the app frame, registered before any page
//     script, stops every `panel_mode` before the overlay's listener sees it;
//   - the server stopping: `server.close()`, as e2e/panel.server-stopped.spec.ts does.
//
// Hostile halves first: every variant of a genuine `element_selected` that breaks one rule — a
// stale mode, a `src` over 1024 UTF-8 bytes (and a two-byte one under 1024 characters), a
// `component` over 256 code points, a `tag` over 64 characters, a negative, infinite or NaN
// rectangle, an extra field — and every thread action, from the iframe or a frame nested in it,
// shows nothing and reaches no thread; only then the genuine message, and a 200-emoji component
// (400 UTF-16 units, 200 code points — a `.length` bound would wrongly refuse it), are shown.
import type { AddressInfo } from "node:net";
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
const WAITING = "Waiting for the page overlay…";
const MISSING = "The page overlay did not load. Is zeo() in this app's Vite or Astro config?";
const NO_ANSWER = "The page overlay did not answer.";
const OTHER_VERSION =
  "The page overlay is from another zeo-devtools version. Restart the dev server.";
const STOPPED = "The dev server stopped. Start devtools from Zeo to continue.";
const ACTIONS = ["send", "cancel", "authorize", "create_thread", "subscribe", "open_in_zeo"];

interface Stack {
  fake: FakeZeoV2;
  server: ViteDevServer;
  appOrigin: string;
  panelUrl: string;
  closed: boolean;
}

function respond(conn: V2Conn, msg: Msg) {
  if ((conn.hello?.client as { kind?: string } | undefined)?.kind !== "panel") {
    return;
  }
  const id = typeof msg.id === "string" ? msg.id : "r";
  const thread = threadInfo("t-new", "New thread", ROOT);
  if (msg.kind === "hello") {
    conn.send({ v: 2, kind: "project_open" });
  } else if (msg.kind === "list_threads") {
    conn.send({ v: 2, kind: "threads", id, items: [] });
  } else if (msg.kind === "create_thread") {
    conn.send({ v: 2, kind: "created", id, thread });
  } else if (msg.kind === "subscribe") {
    conn.send({
      v: 2,
      kind: "snapshot",
      id,
      thread,
      earlier: 0,
      entries: [],
      status: { state: "idle", message: null },
      permissions: [],
    });
  }
}

async function startStack(): Promise<Stack> {
  const fake = await startFakeZeoV2();
  fake.onLine = respond;
  process.env.ZEO_DEVTOOLS_SOCKET = fake.path;
  const server = await createServer({
    root: ROOT,
    configFile: false,
    logLevel: "silent",
    plugins: [react(), zeo()],
    server: { host: "127.0.0.1", port: 0, strictPort: false },
  });
  await server.listen();
  const appOrigin = `http://127.0.0.1:${(server.httpServer!.address() as AddressInfo).port}`;
  const announce = await fake.waitForConn(
    (c) => (c.hello?.client as { kind?: string } | undefined)?.kind === "dev_server",
    10_000,
  );
  const panelUrl = (announce.hello!.client as { panel_url: string }).panel_url;
  return { fake, server, appOrigin, panelUrl, closed: false };
}

async function stopStack(stack: Stack | undefined) {
  if (stack !== undefined) {
    if (!stack.closed) {
      await stack.server.close();
    }
    await stack.fake.dispose();
  }
}

let stack: Stack;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  stack = await startStack();
});

test.afterAll(async () => {
  await stopStack(stack);
});

/** Records, on the panel page, every message from the app's origin (observation only). */
async function recordWire(page: Page, appOrigin: string) {
  await page.addInitScript((origin: string) => {
    if (window.top !== window) {
      return;
    }
    const wire: unknown[] = [];
    (window as unknown as { __zeoWire: unknown[] }).__zeoWire = wire;
    window.addEventListener("message", (e) => e.origin === origin && wire.push(e.data), true);
  }, appOrigin);
}

/** Every console line of the panel page, its arguments as JSON values. */
function recordLogs(page: Page): unknown[][] {
  const logs: unknown[][] = [];
  page.on("console", (m) => {
    void Promise.all(m.args().map((a) => a.jsonValue().catch(() => String(a)))).then((args) =>
      logs.push(args),
    );
  });
  return logs;
}

type Wire = Array<Record<string, unknown> & { kind?: string; mode?: string }>;
const wire = (page: Page) =>
  page.evaluate(() => (window as unknown as { __zeoWire: Wire }).__zeoWire);
const radio = (page: Page, name: string) => page.getByRole("radio", { name, exact: true });
const selectedLine = (page: Page) => page.getByText(/^Selected: /);
const threadActions = (fake: FakeZeoV2) =>
  fake.conns
    .filter((c) => (c.hello?.client as { kind?: string } | undefined)?.kind === "panel")
    .flatMap((c) => c.lines as Msg[])
    .filter((m) => ACTIONS.includes(String(m.kind)));

async function appFrame(page: Page, appOrigin: string): Promise<Frame> {
  await expect
    .poll(() => page.frames().some((f) => f.url().startsWith(appOrigin)), { timeout: 10_000 })
    .toBe(true);
  const frame = page.frames().find((f) => f.url().startsWith(appOrigin))!;
  await expect(frame.locator("#ready")).toHaveText("Fixture app ready");
  return frame;
}

async function chooseEdit(page: Page) {
  const acks = (await wire(page)).filter((m) => m?.kind === "mode_applied").length;
  await radio(page, "Edit").click();
  await expect
    .poll(async () =>
      (await wire(page))
        .filter((m) => m?.kind === "mode_applied")
        .slice(acks)
        .some((m) => m.mode === "edit"),
    )
    .toBe(true);
}

// ---- a hostile app (R4.5, R4.9, R5.3, R5.4, R5.7, R5.8, R6.2) ---------------------------------

test("hostile: no app script changes the selection or reaches the thread; the genuine message does", async ({
  page,
}) => {
  const logs = recordLogs(page);
  await recordWire(page, stack.appOrigin);
  await page.goto(stack.panelUrl);
  await page.getByRole("button", { name: /^new thread$/i }).click();
  await expect(page.getByRole("textbox")).toBeVisible();
  const frame = await appFrame(page, stack.appOrigin);
  await expect(radio(page, "Edit")).toBeEnabled({ timeout: 10_000 });
  await chooseEdit(page);
  await frame.locator("#save").click({ force: true });
  await expect(selectedLine(page)).toBeVisible();
  const genuine = (await wire(page)).filter((m) => m?.kind === "element_selected").at(-1)!;
  const line = await selectedLine(page).textContent();
  await frame.locator("#save").press("Escape");
  await expect(selectedLine(page)).toHaveCount(0);
  const baseline = threadActions(stack.fake).length;

  await frame.evaluate((g: Record<string, unknown>) => {
    const el = g.element as Record<string, unknown>;
    const rectKey = Object.keys(el).find((k) => typeof el[k] === "object" && el[k] !== null)!;
    const rect = el[rectKey] as Record<string, number>;
    const every = (v: number) => Object.fromEntries(Object.keys(rect).map((k) => [k, v]));
    const withEl = (patch: Record<string, unknown>) => ({ ...g, element: { ...el, ...patch } });
    const variants: unknown[] = [
      { ...g, mode: "comment" }, // stale: the panel is in Edit
      withEl({ src: `src/${"a".repeat(1100)}.tsx:1:1-1` }),
      withEl({ src: `${"é".repeat(520)}.tsx:1:1-1` }), // 530 characters, 1050 bytes
      withEl({ component: "C".repeat(257) }),
      withEl({ tag: "t".repeat(65) }),
      withEl({ [rectKey]: every(-1) }),
      withEl({ [rectKey]: every(Infinity) }),
      withEl({ [rectKey]: every(NaN) }),
      { ...g, send: "HOSTILE-SEND" },
      { kind: "send", text: "HOSTILE-SEND", attachments: [] },
      { v: 2, kind: "send", id: "x", text: "HOSTILE-SEND", attachments: [] },
      { kind: "cancel" },
      { kind: "authorize", request_id: "q-1", option_id: "allow" },
      { kind: "create_thread" },
      { kind: "subscribe", target: { thread_id: "t-new" } },
    ];
    for (const v of variants) {
      parent.postMessage(v, "*");
    }
    // A frame nested in the app: the app's origin, but not the iframe's window.
    const nested = document.createElement("iframe");
    nested.srcdoc = `<script>top.postMessage(${JSON.stringify(g)}, "*");</` + "script>";
    document.body.append(nested);
  }, genuine);
  await page.waitForTimeout(800);
  await expect(selectedLine(page), "no hostile variant was shown").toHaveCount(0);
  await expect(radio(page, "Edit")).toHaveAttribute("aria-checked", "true");
  expect(threadActions(stack.fake).length, "no thread action reached Zeo").toBe(baseline);
  expect(JSON.stringify(stack.fake.conns.map((c) => c.lines))).not.toContain("HOSTILE");
  expect(JSON.stringify(stack.fake.conns.map((c) => c.lines))).not.toContain("App.tsx");

  // Benign halves: the genuine message from the iframe's own window, then a long-but-legal name.
  await frame.evaluate((g) => parent.postMessage(g, "*"), genuine);
  await expect(selectedLine(page)).toHaveText(line!);
  const emoji = "😀".repeat(200);
  await frame.evaluate(
    ({ g, c }) =>
      parent.postMessage({ ...g, element: { ...(g.element as object), component: c } }, "*"),
    { g: genuine, c: emoji },
  );
  await expect(selectedLine(page)).toHaveText(line!.replace("App", emoji));
  const logged = JSON.stringify(logs);
  expect(logged, "no log line carries element data").not.toContain("App.tsx");
  expect(logged).not.toContain("😀");
});

// ---- the overlay's own failures (R1.4, R1.5, R1.7, R5.6, R6.1) ----------------------------------

test("an app served without the overlay: waiting, then the did-not-load notice; Interact stays usable", async ({
  page,
}) => {
  test.setTimeout(45_000);
  const logs = recordLogs(page);
  await page.route(
    (url) => url.origin === stack.appOrigin && url.pathname.startsWith("/@zeo-devtools/client"),
    (route) => route.fulfill({ contentType: "text/javascript", body: "export {};" }),
  );
  await page.goto(stack.panelUrl);
  await appFrame(page, stack.appOrigin);
  await expect(page.getByText(WAITING)).toBeVisible();
  await expect(page.getByText(MISSING)).toHaveCount(0);
  await expect(radio(page, "Edit")).toBeDisabled();
  await expect(radio(page, "Comment")).toBeDisabled();
  await radio(page, "Interact").click();
  await expect(radio(page, "Interact")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByText(MISSING)).toBeVisible({ timeout: 15_000 });
  await expect(radio(page, "Edit")).toBeDisabled();
  await expect(radio(page, "Comment")).toBeDisabled();
  await expect
    .poll(() => JSON.stringify(logs), { message: "one structured panel_overlay_missing line" })
    .toContain('"event":"panel_overlay_missing"');
});

test("an overlay from another version: the version notice, and Edit and Comment stay disabled", async ({
  page,
}) => {
  let rewritten = 0;
  await recordWire(page, stack.appOrigin);
  await page.route(
    (url) => url.origin === stack.appOrigin,
    async (route) => {
      const res = await route.fetch();
      if (!/javascript/.test(res.headers()["content-type"] ?? "")) {
        await route.fulfill({ response: res });
        return;
      }
      const body = (await res.text()).replace(/(\bAPP_PROTOCOL\s*=\s*)1\b/g, (_m, head) => {
        rewritten += 1;
        return `${head}99`;
      });
      await route.fulfill({ response: res, body });
    },
  );
  await page.goto(stack.panelUrl);
  await appFrame(page, stack.appOrigin);
  await expect(page.getByText(OTHER_VERSION)).toBeVisible({ timeout: 10_000 });
  expect(rewritten, "the app's copy of the contract was rewritten").toBeGreaterThan(0);
  expect((await wire(page)).find((m) => m?.kind === "overlay_ready")?.protocol).toBe(99);
  await page.waitForTimeout(500);
  await expect(radio(page, "Edit")).toBeDisabled();
  await expect(radio(page, "Comment")).toBeDisabled();
  await expect(radio(page, "Interact")).toHaveAttribute("aria-checked", "true");
});

test("an overlay that never acknowledges: Interact again after 2 s, with a notice", async ({
  page,
}) => {
  await page.addInitScript((origin: string) => {
    if (window.top === window || location.origin !== origin) {
      return;
    }
    window.addEventListener(
      "message",
      (e) => {
        if ((e.data as { kind?: string } | null)?.kind === "panel_mode") {
          e.stopImmediatePropagation();
        }
      },
      true,
    );
  }, stack.appOrigin);
  await page.goto(stack.panelUrl);
  const frame = await appFrame(page, stack.appOrigin);
  await expect(radio(page, "Edit")).toBeEnabled({ timeout: 10_000 });
  await radio(page, "Edit").click();
  await expect(radio(page, "Edit")).toHaveAttribute("aria-checked", "true");
  await expect(radio(page, "Interact")).toHaveAttribute("aria-checked", "true", { timeout: 5000 });
  await expect(page.getByText(NO_ANSWER)).toBeVisible();
  await frame.locator("#save").click();
  await expect(frame.locator("#clicks"), "the page was never out of Interact").toHaveText("1");
});

// ---- the server stops (R1.8) -------------------------------------------------------------------

test("the dev server stopping selects Interact and disables the whole switcher", async ({
  page,
}) => {
  let own: Stack | undefined;
  try {
    own = await startStack();
    await recordWire(page, own.appOrigin);
    await page.goto(own.panelUrl);
    await appFrame(page, own.appOrigin);
    await expect(radio(page, "Edit")).toBeEnabled({ timeout: 10_000 });
    await chooseEdit(page);
    await own.server.close();
    own.closed = true;
    await expect(page.getByText(STOPPED)).toBeVisible({ timeout: 10_000 });
    await expect(radio(page, "Interact")).toHaveAttribute("aria-checked", "true");
    for (const name of ["Interact", "Edit", "Comment"]) {
      await expect(radio(page, name), `${name} disabled`).toBeDisabled();
    }
  } finally {
    await stopStack(own);
  }
});
