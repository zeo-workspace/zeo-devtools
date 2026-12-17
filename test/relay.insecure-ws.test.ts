// Zeo security audit §6.61, area 4, findings 8 and 9 (2026-12-17). The relay trusts Vite's HMR
// socket to keep other pages and machines out: Vite asks for its token only from a connection
// that sends `Origin`, and only while none of the settings below switches that off.
//
// Hostile halves first:
//   - finding 8: with `legacy.skipWebSocketTokenCheck`, `allowedHosts: true`, a non-loopback
//     `server.host` or a CORS policy open to every origin, a pick from a real HMR client must
//     reach Zeo zero times, and the dev server must say why in one `reason=insecure_ws` line
//     naming the setting (wrongly: the relay listens whatever the socket lets in);
//   - finding 9: under Vite's default CORS, another local origin (`http://localhost:3000`) could
//     read `/@vite/client`, which carries the HMR token; it must get no
//     `Access-Control-Allow-Origin` back, and the refusal is said once;
//   - converses: the loopback default still relays, `relayUnsafe: true` relays under an insecure
//     setting (with its warning), and a `server.cors` the user set is left as it is.
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createServer, type InlineConfig, type Logger, type Plugin } from "vite";
import { zeo } from "../src/index.js";
import { insecureWsSettings, isLoopbackHost } from "../src/ws-guard.js";
import { okInserted, startFakeZeo, type FakeZeo } from "./helpers/fake-zeo.js";

const ROOT = fileURLToPath(new URL("./fixtures/app", import.meta.url));
const INSECURE = "zeo-devtools event=disabled reason=insecure_ws";
const CORS_REFUSED = "zeo-devtools event=cors_refused";

type Json = Record<string, unknown>;

const selection: Json = {
  v: 1,
  page_url: "http://127.0.0.1/",
  items: [
    {
      src: { file: "src/App.tsx", line: 20, column: 7, end_line: 22 },
      component: "App",
      dom: {
        tag: "button",
        id: "save",
        classes: [],
        text: "Save draft",
        attrs: {},
        styles: {},
        rect: { x: 1, y: 2, w: 3, h: 4 },
      },
    },
  ],
  screenshot: null,
};

function capturingLogger(lines: string[]): Logger {
  const push = (msg: string) => {
    lines.push(String(msg).replace(/\u001b\[[0-9;]*m/g, ""));
  };
  return {
    info: push,
    warn: push,
    warnOnce: push,
    error: push,
    clearScreen: () => {},
    hasErrorLogged: () => false,
    hasWarned: false,
  };
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) {
    await c();
  }
});

interface Run {
  port: number;
  logs: string[];
  token: string;
}

async function serve(plugins: Plugin[], extra: InlineConfig = {}): Promise<Run> {
  const logs: string[] = [];
  const server = await createServer({
    root: ROOT,
    configFile: false,
    logLevel: "info",
    customLogger: capturingLogger(logs),
    plugins,
    ...extra,
    server: { host: "127.0.0.1", port: 0, strictPort: false, ...extra.server },
  });
  await server.listen();
  cleanups.push(() => server.close());
  const port = (server.httpServer!.address() as AddressInfo).port;
  return { port, logs, token: server.config.webSocketToken };
}

async function fake(): Promise<FakeZeo> {
  const f = await startFakeZeo();
  f.reply = { kind: "json", value: okInserted(1) };
  cleanups.push(() => f.dispose());
  return f;
}

/** One `zeo:select` from a real HMR client; the `zeo:result` it got, or undefined. */
async function pick(run: Run, ms = 3000): Promise<Json | undefined> {
  const ws = new WebSocket(`ws://127.0.0.1:${run.port}/?token=${run.token}`, "vite-hmr");
  cleanups.push(async () => ws.close());
  let result: Json | undefined;
  ws.addEventListener("message", (e) => {
    const message = JSON.parse(String(e.data)) as Json;
    if (message.type === "custom" && message.event === "zeo:result") {
      result = message.data as Json;
    }
  });
  await new Promise<void>((ok, fail) => {
    ws.addEventListener("open", () => ok(), { once: true });
    ws.addEventListener("error", () => fail(new Error("HMR socket did not open")), {
      once: true,
    });
  });
  ws.send(JSON.stringify({ type: "custom", event: "zeo:select", data: selection }));
  const end = Date.now() + ms;
  while (result === undefined && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 20));
  }
  return result;
}

const lines = (logs: string[], prefix: string) => logs.filter((l) => l.includes(prefix));

const insecureCases: Array<{ name: string; setting: string; config: InlineConfig }> = [
  {
    name: "legacy.skipWebSocketTokenCheck",
    setting: "skip_token_check",
    config: { legacy: { skipWebSocketTokenCheck: true } },
  },
  {
    name: "server.allowedHosts: true",
    setting: "allowed_hosts_all",
    config: { server: { allowedHosts: true } },
  },
  {
    name: "server.host 0.0.0.0",
    setting: "host_not_loopback",
    config: { server: { host: "0.0.0.0" } },
  },
  { name: "server.host: true", setting: "host_not_loopback", config: { server: { host: true } } },
  { name: "server.cors: true", setting: "cors_any_origin", config: { server: { cors: true } } },
];

describe("finding 8: the relay stays off when the HMR socket lets anyone in", () => {
  for (const c of insecureCases) {
    it(`hostile: ${c.name} relays nothing and says why once`, async () => {
      const zeoFake = await fake();
      const run = await serve(zeo({ socketPath: zeoFake.path, panel: false }), c.config);
      expect(await pick(run, 700)).toBeUndefined();
      expect(zeoFake.requests).toHaveLength(0);
      const said = lines(run.logs, INSECURE);
      expect(said).toHaveLength(1);
      expect(said[0]).toContain(c.setting);
    });
  }

  it("hostile converse: the loopback default relays and logs no insecure_ws line", async () => {
    const zeoFake = await fake();
    const run = await serve(zeo({ socketPath: zeoFake.path, panel: false }));
    expect(await pick(run)).toEqual(okInserted(1));
    expect(zeoFake.requests).toHaveLength(1);
    expect(lines(run.logs, "insecure_ws")).toHaveLength(0);
  });

  it("relayUnsafe: true relays under an insecure setting, and warns once", async () => {
    const zeoFake = await fake();
    const run = await serve(zeo({ socketPath: zeoFake.path, panel: false, relayUnsafe: true }), {
      legacy: { skipWebSocketTokenCheck: true },
    });
    expect(await pick(run)).toEqual(okInserted(1));
    expect(zeoFake.requests).toHaveLength(1);
    expect(lines(run.logs, INSECURE)).toHaveLength(0);
    const warned = lines(run.logs, "reason=insecure_ws");
    expect(warned).toHaveLength(1);
    expect(warned[0]).toContain("relay_unsafe=true");
  });
});

describe("finding 9: another local origin cannot read the HMR token", () => {
  const client = (run: Run, origin: string) =>
    fetch(`http://127.0.0.1:${run.port}/@vite/client`, { headers: { Origin: origin } });

  it("hostile: http://localhost:3000 gets no Access-Control-Allow-Origin, said once", async () => {
    const run = await serve(zeo({ panel: false }));
    for (let i = 0; i < 2; i++) {
      const res = await client(run, "http://localhost:3000");
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
      await res.text();
    }
    const said = lines(run.logs, CORS_REFUSED);
    expect(said).toHaveLength(1);
    expect(said[0]).toContain("origin=http://localhost:3000");
  });

  it("the dev server's own origin is still allowed", async () => {
    const run = await serve(zeo({ panel: false }));
    const own = `http://127.0.0.1:${run.port}`;
    const res = await client(run, own);
    expect(res.headers.get("access-control-allow-origin")).toBe(own);
    expect(lines(run.logs, CORS_REFUSED)).toHaveLength(0);
  });

  it("a server.cors the user set is kept as it is", async () => {
    const run = await serve(zeo({ panel: false }), {
      server: { cors: { origin: "http://localhost:3000" } },
    });
    const res = await client(run, "http://localhost:3000");
    expect(res.headers.get("access-control-allow-origin")).toBe("http://localhost:3000");
  });
});

describe("the guard's classification", () => {
  it("loopback hosts", () => {
    for (const host of [undefined, "localhost", "127.0.0.1", "127.1.2.3", "::1", "[::1]"]) {
      expect(isLoopbackHost(host)).toBe(true);
    }
    for (const host of [true, "0.0.0.0", "::", "192.168.1.50", "example.com", "", false]) {
      expect(isLoopbackHost(host)).toBe(host === false);
    }
  });

  it("names every insecure setting at once", () => {
    expect(
      insecureWsSettings({
        legacy: { skipWebSocketTokenCheck: true },
        server: { allowedHosts: true, host: "0.0.0.0", cors: { origin: "*" } },
      }),
    ).toEqual(["skip_token_check", "allowed_hosts_all", "host_not_loopback", "cors_any_origin"]);
    expect(
      insecureWsSettings({
        server: { allowedHosts: [], host: "localhost", cors: { origin: /x/ } },
      }),
    ).toEqual([]);
  });

  it("an HMR socket on a port of its own is insecure unless it is bound to loopback", () => {
    const at = (ws: { host?: string; port?: number; server?: unknown }) =>
      insecureWsSettings({ server: { port: 5173, ws } });
    expect(at({ port: 24678 })).toEqual(["ws_host_not_loopback"]);
    expect(at({ port: 24678, host: "0.0.0.0" })).toEqual(["ws_host_not_loopback"]);
    expect(at({ port: 24678, host: "127.0.0.1" })).toEqual([]);
    expect(at({ port: 5173 })).toEqual([]);
    expect(at({ port: 24678, server: {} })).toEqual([]);
    expect(at({})).toEqual([]);
    // Vite 6 and 7: the same options under `server.hmr`.
    expect(insecureWsSettings({ server: { port: 5173, hmr: { port: 24678 } } })).toEqual([
      "ws_host_not_loopback",
    ]);
  });
});
