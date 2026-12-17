// What keeps other pages and other machines off Vite's HMR socket, which the picker's relay
// rides (Zeo security audit §6.61, area 4, findings 8 and 9, 2026-12-17).
//
// Vite asks for its per-server token only from a connection that sends `Origin`, and lets a
// connection without one through (`shouldHandle` in vite/dist/node/chunks/node.js). That is
// safe only while the socket is reachable from this machine alone, the `Host` check is on, the
// token check is on, and no other origin can read the token out of `/@vite/client`. Each
// setting below switches one of those off.
import { isIP } from "node:net";
import type { CorsOptions, Logger } from "vite";
import { logValue } from "./session.js";

/** Where Vite's HMR socket listens when it is not the dev server's own port. */
interface WsListen {
  host?: string;
  port?: number;
  server?: unknown;
}

/** The parts of Vite's resolved config the guard reads; a plain object in the unit tests. */
export interface WsGuardConfig {
  legacy?: { skipWebSocketTokenCheck?: boolean };
  server: {
    allowedHosts?: string[] | true;
    host?: string | boolean;
    cors?: boolean | { origin?: unknown };
    port?: number;
    ws?: false | WsListen;
    /** Vite 6 and 7 name it `server.hmr`; Vite 8 still accepts that, deprecated. */
    hmr?: boolean | WsListen;
  };
}

/**
 * Whether Vite's `server.host` keeps the dev server on loopback. `undefined` and `false` are
 * Vite's own default (`localhost`); `true`, `0.0.0.0` and `::` listen on every interface. Any
 * other name could resolve anywhere, so only loopback literals count.
 */
export function isLoopbackHost(host: string | boolean | undefined): boolean {
  if (host === undefined || host === false) {
    return true;
  }
  if (host === true) {
    return false;
  }
  const bare = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  if (bare === "localhost" || bare === "::1") {
    return true;
  }
  return isIP(bare) === 4 && bare.startsWith("127.");
}

/** A CORS setting that lets every origin read the dev server, the HMR token included. */
function corsAnyOrigin(cors: WsGuardConfig["server"]["cors"]): boolean {
  if (cors === true) {
    return true;
  }
  if (typeof cors !== "object") {
    return false;
  }
  return cors.origin === true || cors.origin === "*";
}

/**
 * Whether `server.ws` puts the HMR socket on a port of its own that other machines reach. On a
 * separate port Vite listens on `server.ws.host`, and with none on every interface: not the
 * `localhost` that `server.host` defaults to.
 */
function separateWsOffLoopback(server: WsGuardConfig["server"]): boolean {
  const ws = [server.ws, server.hmr].find(
    (o): o is WsListen => typeof o === "object" && o.port !== undefined,
  );
  if (ws === undefined || ws.server !== undefined || ws.port === server.port) {
    return false;
  }
  return ws.host === undefined || !isLoopbackHost(ws.host);
}

/** The settings, as log tokens, that let a page or a machine other than the dev page in. */
export function insecureWsSettings(config: WsGuardConfig): string[] {
  const found: string[] = [];
  if (config.legacy?.skipWebSocketTokenCheck === true) {
    found.push("skip_token_check");
  }
  if (config.server.allowedHosts === true) {
    found.push("allowed_hosts_all");
  }
  if (!isLoopbackHost(config.server.host)) {
    found.push("host_not_loopback");
  }
  if (separateWsOffLoopback(config.server)) {
    found.push("ws_host_not_loopback");
  }
  if (corsAnyOrigin(config.server.cors)) {
    found.push("cors_any_origin");
  }
  return found;
}

/** Vite's default `server.cors` origin (`defaultAllowedOrigins` in Vite 6.0.9+). */
const VITE_DEFAULT_ORIGINS = /^https?:\/\/(?:(?:[^:]+\.)?localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/;

/**
 * Whether a refused origin is one Vite's default would have let in: the case a user notices
 * (another local app loading this dev server), and so the one worth a log line.
 */
const viteDefaultWouldAllow = (origin: string): boolean => VITE_DEFAULT_ORIGINS.test(origin);

/** The origins of the URLs the dev server prints (`server.resolvedUrls`). */
function ownOrigins(urls: { local: string[]; network: string[] } | null): Set<string> {
  const origins = new Set<string>();
  for (const url of [...(urls?.local ?? []), ...(urls?.network ?? [])]) {
    try {
      origins.add(new URL(url).origin);
    } catch {
      // Not a URL: nothing to allow.
    }
  }
  return origins;
}

/**
 * Whether the relay may listen on this server's HMR socket (finding 8). With an insecure setting
 * it stays off and says which, once, unless the user opted in with `relayUnsafe: true`.
 */
export function relayWsAllowed(
  config: WsGuardConfig,
  relayUnsafe: boolean,
  logger: Pick<Logger, "warn">,
): boolean {
  const insecure = insecureWsSettings(config);
  if (insecure.length === 0) {
    return true;
  }
  const settings = `settings=${insecure.join(",")}`;
  if (!relayUnsafe) {
    logger.warn(
      `zeo-devtools event=disabled reason=insecure_ws ${settings} ` +
        `hint=${logValue("other pages or machines can reach Vite's HMR socket; set relayUnsafe: true to relay anyway")}`,
    );
    return false;
  }
  logger.warn(
    `zeo-devtools event=warning reason=insecure_ws ${settings} relay_unsafe=true ` +
      `hint=${logValue("other pages or machines can stage mentions in Zeo's composer")}`,
  );
  return true;
}

/** What the CORS check reads of the dev server. */
interface CorsServer {
  resolvedUrls: { local: string[]; network: string[] } | null;
  config: { logger: Pick<Logger, "warn"> };
}

/**
 * A `server.cors.origin` that allows only the dev server's own origins (finding 9). Vite's
 * default lets every `localhost` origin read `/@vite/client`, which carries the HMR token the
 * relay relies on. The first refusal Vite's default would have allowed is logged once, so a
 * backend app loading this server knows what to set.
 */
export function ownOriginCors(
  server: () => CorsServer | undefined,
): NonNullable<CorsOptions["origin"]> {
  let refusalSaid = false;
  return (origin, callback) => {
    // The cors package's callback is node-style: a null error, then the verdict.
    const answer = callback as (error: Error | null, allow: boolean) => void;
    if (origin === undefined) {
      answer(null, false);
      return;
    }
    const current = server();
    const allowed = ownOrigins(current?.resolvedUrls ?? null).has(origin);
    if (!allowed && !refusalSaid && viteDefaultWouldAllow(origin)) {
      refusalSaid = true;
      current?.config.logger.warn(
        `zeo-devtools event=cors_refused origin=${logValue(origin)} ` +
          `hint=${logValue("zeo-devtools narrows Vite's default CORS to this server's own origin; set server.cors to allow another one")}`,
      );
    }
    answer(null, allowed);
  };
}
