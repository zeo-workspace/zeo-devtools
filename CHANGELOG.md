# Changelog

All notable changes to `@lucascouts/zeo-devtools` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.4.1] — 2026-12-20

No change to the package's own code or to its dependency ranges.

### Added

- `SECURITY.md` in the repository: where to report a vulnerability, and what is guarded.

### Changed

- Development dependencies: astro 7.5.1 and `@astrojs/compiler-rs` 0.6.0 (both still pinned exactly), eslint 10.17.0. The lockfile also moves `@babel/parser` to 8.1.7, which the published range `^8.1.6` already accepted.
- GitHub Actions at their newest pinned releases, release-please-action 5.0.2 among them.

## [0.4.0] — 2026-12-18

A security release for the picker's relay and the dev server's CORS, and the socket path on macOS. Two settings that worked before now turn the relay off or refuse an origin; each case logs one line naming it.

### Added

- **Zeo's socket is found on macOS.** With no `socketPath` and no `$ZEO_DEVTOOLS_SOCKET`, the default is `$TMPDIR/zeo/devtools.sock` on macOS, where Zeo's bridge listens (patch 0052) and there is no `XDG_RUNTIME_DIR`; the path limit there is 103 bytes. Linux is unchanged.

### Security

- **The relay stays off when Vite's socket checks are off** (Zeo security audit §6.61, area 4, finding 8). The picker's relay rides Vite's HMR socket and inherits its checks, so with `legacy.skipWebSocketTokenCheck: true`, `server.allowedHosts: true`, a non-loopback `server.host`, an HMR socket on a separate port not bound to loopback, or `server.cors` open to every origin, any page or LAN peer could stage mentions in Zeo's composer. In those cases the relay is now off, and the dev server logs one `zeo-devtools event=disabled reason=insecure_ws settings=<which>` line. The new option `relayUnsafe: true` relays anyway, with a warning.
- **Only the dev server's own origin reads it cross-origin** (finding 9). Vite's default CORS let any `localhost` origin read `/@vite/client` and the HMR token in it. When `server.cors` is not set, the plugin now allows only the dev server's own origins, and logs the first refused local origin once (`event=cors_refused`). An app on another local port that loads this dev server's assets needs `server.cors` set to its origin.

## [0.3.3] — 2026-12-10

No change to the package's own code. Its one runtime dependency that moved, `@babel/parser`, now requires 8.1.6 or later; the rest are development dependencies.

### Changed

- Every development dependency at its newest compatible release, the seven-day release cooldown waived by the operator: astro 7.5.0 (still pinned exactly), vite 8.4.2, vitest 5.1.2, `@playwright/test` 1.66.0, typescript-eslint 8.75.0, eslint 10.16.0, prettier 3.10.2, globals 17.15.0, `@types/node` 26.6.12, `@vitejs/plugin-react` 6.3.1, `@axe-core/playwright` 4.14.1. TypeScript stays at 6.0.3, which typescript-eslint still requires. The css-what 8.1.0 override from 0.3.2 stays.

## [0.3.2] — 2026-12-10

Development dependencies only: nothing in the published package changes, and neither dependency below reaches a project that installs it.

### Security

- **minimatch 11.0.10** ([GHSA-3924-r96c-gp9w](https://github.com/advisories/GHSA-3924-r96c-gp9w), low): 11.0.6–11.0.9 let a `__proto__` pattern key bypass the cache-key weighting of the shared matcher cache. It arrives through `eslint` and `typescript-eslint`.
- **css-what 8.1.0** ([GHSA-2xp8-p559-r942](https://github.com/advisories/GHSA-2xp8-p559-r942), [GHSA-9j36-46c5-8qff](https://github.com/advisories/GHSA-9j36-46c5-8qff), [GHSA-4x64-245j-54h4](https://github.com/advisories/GHSA-4x64-245j-54h4), published 2026-12-10): 7.0.0 exhausts the call stack on deeply nested selectors, when parsing and when serialising, and re-emits raw CSS delimiters. It arrives through `astro` → `svgo`, which declares `^7.0.0` with no 7.x fix, so the fixed major is forced by `overrides`; `svgo` was exercised against it directly and the e2e suite covers the Astro dev path. The override goes once `svgo` accepts 8.

## [0.3.1] — 2026-12-05

### Security

- **A permission card shows what it approves.** The panel offered Allow and Always allow under the tool call's title alone, so an MCP call's parameters, or a command behind a short title, were approved unseen (Zeo security audit, 2026-12-05). The card now shows the call's kind and its raw input as plain text, in a scrollable block, before the buttons; an expanded tool entry shows the same block. The two fields (`tool_kind`, `raw_input`) are optional in the panel's schemas, so a message without them still parses.
- **The panel names its version to Zeo.** Its hello carries `panel_version` (this package's version), and Zeo sends the two fields, and offers Always allow, only to a panel newer than 0.3.0 — 0.3.0 decodes strictly and would drop a message carrying them. It needs a Zeo with patch 0063 of 2026-12-05. An older Zeo refuses the unknown field; the panel then says its hello once more without it (one `event=hello_downgraded` WARN line) and runs as a 0.3.0 panel: no parameters, no Always allow.

## [0.3.0] — 2026-12-02

The devtools panel: the running app beside a chat with Zeo's agent, on devtools threads of its own, with modes to select an element of the app. It needs a Zeo built with USE `devtools-panel`. Chromium (Chrome included) is now the only supported browser.

### Added

- A devtools panel served by the dev server on the app's host at another port, its URL printed under Vite's own as `Zeo panel:`. The app runs in a sandboxed frame on the right; the left side lists the project's devtools threads, creates a new one, and chats on it: send, stream, Stop, permission answers, and the app's current address above the frame. Its divider resizes by pointer or keyboard.
- Panel modes: a switcher above the app frame with **Interact** (the app works as usual), **Edit** and **Comment** (a click selects the tagged element under the pointer, highlighted with its component and `file:line`, and the strip shows `Selected: <component> · <file>:<line>`; Escape clears it). An in-app overlay, live as soon as the panel shows the app, does the highlighting; Edit and Comment stay disabled until it reports in, and after 10 s the strip asks whether `zeo()` is in the app's config. The standalone picker is not mounted inside the panel's frame.
- Options `panelPort` (a fixed port, 1024–65535; a free port when unset) and `panel` (`false` serves no panel and announces nothing).
- The dev server announces itself to Zeo (root, app URL and panel URL) over a long-lived session on the devtools socket, retrying after 1, 2, 4, 8 and 16 seconds and then every 30 seconds. Zeo's `devtools: start` and `devtools: open in browser` actions use it to find the running project.
- The panel follows the project's state in Zeo: closing the project disables it with "Open this project in Zeo to continue", and reopening it restores the panel without a reload.
- Dev-server lines `panel_server_open`, `panel_server_closed`, `panel_refused`, `panel_limit`, `panel_closed`, `panel_error`, `panel_disabled`, `session_open`, `session_closed`, `session_unreachable`, `session_refused` and `zeo_too_old`, as `key=value` with the project root and never message text.

### Changed

- The dev server opens a session to Zeo when it starts, even if no page uses the picker. `panel: false` turns that off.
- Panel and session log lines name the project root. Picker relay lines still do not.
- `npm run e2e` builds first, since the panel suites load the page from `dist/panel/`; the E2E suite now includes the panel and an axe accessibility check. `npm run test:package` builds and checks that every JavaScript map under `dist/` embeds its sources.
- Dependency floors: `zod` ^4.6.7 and `@babel/parser` ^8.1.3 (runtime); development dependencies at their newest versions on 2026-11-29 (astro 7.4.13, typescript-eslint 8.73.0, vitest 5.1.1, happy-dom 21, and the Dependabot updates of #4, #5, #7, #10 and #11). TypeScript stays on 6.0.x, the range typescript-eslint accepts. cross-spawn 7.1.2, published 2026-11-29, is less than seven days older than this release: the dependency cooldown is waived in this workspace (operator, 2026-11-19).

### Fixed

- A screenshot no longer goes missing when sharing starts again after **Stop sharing** on a busy machine. The capture sends a frame only when the tab repaints, so the new stream could wait for one until the 500 ms limit ran out, and the selection went without an image. While the video starts, the picker now asks Chromium's capture for a frame (`ImageCapture.grabFrame()`). The 500 ms limit itself is unchanged, and the comment beside `FRAME_WAIT_MS` now records the measurement behind it.

### Removed

- Firefox support. The supported browser is Chromium (Chrome included); the E2E suite and CI run Chromium only. A browser that cannot share a single tab still sends selections without an image, as before.

### Security

- The panel API answers only the panel page itself: a request without the exact `Host`, the panel's own `Origin` (required on a `POST`) and `Sec-Fetch-Site: same-origin` is refused with 403, a `POST` that is not `application/json` with 415, and a body past 8 MiB with 413. Every response carries a strict Content-Security-Policy with `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `nosniff` and `no-referrer`.
- The app's frame has no top navigation, and the app can tell the panel only its address and title; no message from it can send, cancel, answer or create anything in a thread. A panel opened by another page refuses to connect, and at most four panels are open at once.
- The panel's markdown renderer and its message parsing are past two advisories that reached them: zod 4.6.7 (GHSA-mrhx-c7xc-m3w5: messages from the app frame have no byte cap) and markdown-it 15.0.3 (GHSA-gfr2-rv44-r23c: an unclosed reference-definition title in model output hung the panel tab). Development-only advisories in undici, minimatch (GHSA-g3hv-75wg-m249, through typescript-eslint) and cross-spawn (GHSA-ghv9-86vm-4v8m, through eslint) are closed too; nothing of them ships.
- Known residual: an app can open the panel URL as a `noopener` popup on a click. It starts as a normal panel the app cannot reach, and holds one of the four slots until it is closed.

## [0.2.0] — 2026-10-15

Astro support, and the first version published to npm.

### Added

- `.astro` templates are tagged in `astro dev`: every intrinsic HTML element gets `data-zeo-src` with the line and column the editor shows, multi-byte characters included, and `data-zeo-c` with the file name as the component. Components, `Fragment`, `slot`, `script`, `style`, the contents of raw-text containers and excluded names stay untagged, and the transform returns a source map.
- `zeoAstro(options)`, an Astro integration for `integrations`: under `astro dev` it adds `zeo(options)` to Astro's Vite plugins and loads the picker on every page; under any other command it adds nothing, so `astro build` output carries no `data-zeo-*` attribute and no picker code.
- `@astrojs/compiler-rs` `>= 0.4.1` as an optional peer dependency, resolved from the app root first, then from the app's `astro`. A copy that reports UTF-8 byte offsets (before 0.4) is skipped.
- Dev-server warnings `astro_compiler_missing`, `astro_compiler_incompatible` and `astro_parse_failed`: the module, or every `.astro` module, is left unchanged and the line says why.
- The package is published to npm with provenance (`publishConfig.provenance`), and declares its repository, homepage and issue tracker.

### Changed

- `zeo()` returns three plugins instead of two: the `.astro` tagger runs as its own `order: "pre"` transform, so it sees templates before Astro compiles them while the JSX tagger keeps its original order.
- Install from npm with `npm i -D @lucascouts/zeo-devtools`. The tarball route is now a development note in the README.
- The npm name is `@lucascouts/zeo-devtools`, matching the repository. A first upload as `@lucascouts/vite-plugin-zeo` on 2026-10-15 was withdrawn the same day; option errors now start with `zeo-devtools:`.

### Fixed

- `zeo()` registered more than once, for example next to `zeoAstro()`, no longer relays every pick once per copy: only the first relay listens, and the others log `reason=duplicate_plugin`.

## [0.1.0] — 2026-10-10

The element picker, shipped with Zeo's devtools bridge (patch `0052`). Not published to npm; installed from a tarball.

### Added

- In `vite dev`, every intrinsic JSX element of a `.jsx`/`.tsx` file inside the Vite root gets `data-zeo-src` (root-relative path and lines) and `data-zeo-c` (its enclosing component). Components, fragments and an `exclude` list (react-three-fiber names built in) stay untagged; nothing is tagged in `build` or `test` mode.
- An in-page picker in a shadow root, toggled by `Alt+Shift+Z` or a floating button: hover highlight with `<Component> · path:line`, click to send, Shift+click to select up to 20 elements, Esc to cancel, and a toast for each outcome.
- Tab screenshots on Chromium through `getDisplayMedia`, cropped to the selection and downsized in the page; Firefox and other browsers send without an image.
- A relay over Vite's HMR WebSocket that validates each selection against a shared wire contract, confines paths to the Vite root and writes one JSON line to `$XDG_RUNTIME_DIR/zeo/devtools.sock` (`ZEO_DEVTOOLS_SOCKET` or `socketPath` override it). It refuses to start on Vite older than 6.0.9 or with `server.ws: false`.
- Options `socketPath`, `shortcut`, `exclude` and `screenshot`, validated at config load.
