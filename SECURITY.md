# Security policy

zeo-devtools is a Vite dev-server plugin: it relays the element you pick in the page you are
developing, and the devtools panel's chat, to the Zeo editor on the same machine. A flaw in
it can let a web page reach your editor's agent, so reports are welcome and handled privately.

## Reporting a vulnerability

Use GitHub's **private vulnerability reporting** on this repository (Security tab →
*Report a vulnerability*). Please do not open a public issue for a security report. Include
the version of `@lucascouts/zeo-devtools`, the Vite or Astro version, a reproduction and the
impact. Expect an acknowledgement within a few days.

A flaw in Zeo's side of the connection (the devtools bridge) is reported at
[`zeo-workspace/zeo`](https://github.com/zeo-workspace/zeo/security) instead; say so if you
are unsure, and the report will be moved.

## Supported versions

Only the latest version published on npm is supported; fixes are not backported.

## What zeo-devtools guards, and what it does not

It runs in `vite dev` and `astro dev` only: every plugin is `apply: "serve"`, so a production
build carries no picker code and no source-location attributes. A selection travels over
Vite's own HMR WebSocket to the dev server, which writes it to Zeo's devtools bridge, a Unix
socket under `$XDG_RUNTIME_DIR/zeo/` (`$TMPDIR/zeo/` on macOS). The relay refuses to start on
a Vite older than 6.0.9, which has no Origin and token check on that WebSocket
(CVE-2025-24010), and stays off while a Vite setting lets another page or machine onto it (a
`server.host` other than loopback, for one) unless you set `relayUnsafe`. A picked element is
never sent to the agent by itself: it waits in Zeo's composer until you send the message.

The devtools panel is the one part that listens on a TCP port of its own: it is served on the
app's host (loopback only) at another port, so that it is a different origin from the app it
frames, and its API refuses any request without the panel's exact `Host`,
`Sec-Fetch-Site: same-origin` and, when the request carries one, the panel's exact `Origin`.
A message typed in the panel is sent when you press Enter.

It does **not** guard against a process running as the same user, which can write to the
bridge socket directly, nor against the scripts of the page you are developing, third-party
ones included: they can place mentions in the composer, though never send them. The
[README's security model](README.md#security-model) has the detail.

## Supply chain

Releases are published to npm by GitHub Actions through npm's trusted publisher, with a
provenance attestation; every action is pinned by commit SHA and installs come from the
committed lockfile (`npm ci`).
