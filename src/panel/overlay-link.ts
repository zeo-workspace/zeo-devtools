// The state machine between the panel's mode switcher and the page overlay (story 054, R1, R4.5,
// R5.6, R6). It owns the switcher, a notice and the selection line, all in the app bar.
//
// Readiness. Edit and Comment wait for the overlay (R1.4); 10 s after an iframe `load` without
// one, the pane says the overlay did not load (R1.5); an `overlay_ready` of another protocol says
// which side is out of date and keeps them disabled (R5.6). The client may post `overlay_ready`
// before or after the panel sees the iframe's `load`, so each `load` also re-posts the wanted mode
// as a probe: the overlay's `mode_applied` proves it runs in the new page whatever the order (tech
// review of 3.3). Each ready re-posts the wanted mode, so a mode survives a reload or a navigation
// (R1.6); until then the switcher shows Interact, which is what the page is in.
//
// Acknowledgement. Each `panel_mode` the operator chose waits 2 s for a `mode_applied` of the same
// mode; without one, the panel returns to Interact, tells the overlay so, and says it did not
// answer (R1.7).
//
// Selection. An `element_selected` of the current mode shows "Selected: <component> ·
// <file>:<line>" (the tag name without a component); one of another mode is stale (R4.5). It is
// shown and nothing more: nothing here reaches the thread, the composer or Zeo (R4.9).
//
// Logs carry the event and the mode or protocol, never element data (R6.1, R6.2); readiness is
// logged when it changes, so an app posting `overlay_ready` in a loop costs no log lines.
import type { AppToPanel, PanelMode } from "../contract-app.js";
import { APP_PROTOCOL, PANEL_MODES } from "../contract-app.js";
import type { AppFrame } from "./app-frame.js";
import { ModeSwitch } from "./mode-switch.js";
import { TEXT } from "./text.js";
import type { Logger } from "./transport.js";

/** How long after the iframe's `load` the overlay has to report ready (assumption A8). */
export const OVERLAY_READY_WAIT_MS = 10_000;
/** How long a `panel_mode` waits for its `mode_applied` (assumption A8). */
export const MODE_ACK_WAIT_MS = 2_000;

export interface OverlayLinkDeps {
  frame: Pick<AppFrame, "post" | "onMessage" | "onLoad" | "bar">;
  log: Pick<Logger, "info" | "warn">;
}

type Phase = "waiting" | "missing" | "ready" | "wrong_protocol";

/** `src/App.tsx:20:7-22` → `src/App.tsx:20`. */
const fileLine = (src: string): string => src.replace(/:(\d+):\d+-\d+$/, ":$1");

export class OverlayLink {
  readonly switcher: ModeSwitch;
  private readonly frame: OverlayLinkDeps["frame"];
  private readonly log: OverlayLinkDeps["log"];
  private readonly notice: HTMLElement;
  private readonly selection: HTMLElement;
  private phase: Phase = "waiting";
  /** The last `overlay_ready` named another protocol; a matching one clears it. */
  private protocolMismatch = false;
  /** The mode the operator wants; the page holds it only while the overlay is ready. */
  private mode: PanelMode = "interact";
  private stopped = false;
  private readyTimer: ReturnType<typeof setTimeout> | undefined;
  private ackTimer: ReturnType<typeof setTimeout> | undefined;
  private awaitedAck: PanelMode | null = null;

  constructor(deps: OverlayLinkDeps) {
    this.frame = deps.frame;
    this.log = deps.log;
    const bar = deps.frame.bar();
    const doc = bar.ownerDocument;
    this.switcher = new ModeSwitch(doc, (mode) => this.choose(mode));
    this.notice = doc.createElement("span");
    this.notice.className = "overlay-notice";
    this.notice.setAttribute("role", "status");
    this.selection = doc.createElement("span");
    this.selection.className = "overlay-selection";
    this.selection.setAttribute("aria-live", "polite");
    bar.prepend(this.switcher.element, this.notice, this.selection);
    deps.frame.onLoad(() => this.onLoad());
    deps.frame.onMessage((message) => this.onMessage(message));
    this.say(TEXT.overlayWaiting);
    this.render();
  }

  /** The panel server stopped (story 055 R3.8): Interact, and the whole switcher off (R1.8). */
  serverStopped(): void {
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    this.clearAck();
    this.clearSelection();
    if (this.mode !== "interact") {
      this.mode = "interact";
      this.log.info({ event: "panel_mode_changed", mode: "interact" });
      this.frame.post({ kind: "panel_mode", mode: "interact" });
    }
    this.render();
  }

  /** The panel server answers again: the switcher is usable as readiness allows. */
  serverBack(): void {
    if (this.stopped) {
      this.stopped = false;
      this.render();
    }
  }

  private render(): void {
    const ready = this.phase === "ready";
    this.switcher.render({
      mode: ready ? this.mode : "interact",
      enabled: new Set<PanelMode>(ready ? PANEL_MODES : ["interact"]),
      disabled: this.stopped,
    });
  }

  private say(text: string, tone?: "error"): void {
    this.notice.textContent = text;
    if (tone === undefined) {
      delete this.notice.dataset.tone;
    } else {
      this.notice.dataset.tone = tone;
    }
  }

  private clearSelection(): void {
    this.selection.textContent = "";
  }

  private clearAck(): void {
    clearTimeout(this.ackTimer);
    this.ackTimer = undefined;
    this.awaitedAck = null;
  }

  private setReady(protocol: number | null): void {
    clearTimeout(this.readyTimer);
    const was = this.phase;
    this.phase = "ready";
    if (was !== "ready") {
      this.say("");
      this.log.info({ event: "panel_overlay_ready", ...(protocol === null ? {} : { protocol }) });
    }
    this.render();
  }

  private onLoad(): void {
    clearTimeout(this.readyTimer);
    this.clearAck();
    this.clearSelection();
    if (this.phase !== "wrong_protocol") {
      this.phase = "waiting";
      this.say(TEXT.overlayWaiting);
    }
    this.render();
    // The probe: a live overlay answers `mode_applied`, which counts as ready (see the header).
    if (!this.stopped) {
      this.frame.post({ kind: "panel_mode", mode: this.mode });
    }
    this.readyTimer = setTimeout(() => {
      if (this.phase === "waiting") {
        this.phase = "missing";
        this.say(TEXT.overlayMissing, "error");
        this.log.warn({ event: "panel_overlay_missing" });
        this.render();
      }
    }, OVERLAY_READY_WAIT_MS);
  }

  private onMessage(message: AppToPanel): void {
    switch (message.kind) {
      case "overlay_ready":
        this.onReady(message.protocol);
        return;
      case "mode_applied":
        if (this.awaitedAck === message.mode) {
          this.clearAck();
        }
        if ((this.phase === "waiting" || this.phase === "missing") && !this.protocolMismatch) {
          this.setReady(null);
        }
        return;
      case "element_selected":
        if (this.phase === "ready" && message.mode === this.mode) {
          const { component, tag, src } = message.element;
          this.selection.textContent = `${TEXT.selectedPrefix}${component ?? tag} · ${fileLine(src)}`;
        }
        return;
      case "selection_cleared":
        this.clearSelection();
        return;
      case "app_location":
        return;
    }
  }

  private onReady(protocol: number): void {
    clearTimeout(this.readyTimer);
    this.clearSelection();
    if (protocol !== APP_PROTOCOL) {
      this.clearAck();
      if (!this.protocolMismatch) {
        this.log.warn({ event: "panel_overlay_protocol", protocol });
      }
      this.protocolMismatch = true;
      this.phase = "wrong_protocol";
      this.say(TEXT.overlayProtocol, "error");
      this.render();
      return;
    }
    this.protocolMismatch = false;
    this.setReady(protocol);
    if (!this.stopped) {
      this.send(this.mode);
    }
  }

  private choose(mode: PanelMode): void {
    if (this.stopped || (mode !== "interact" && this.phase !== "ready")) {
      return;
    }
    this.mode = mode;
    this.clearSelection();
    this.say("");
    this.log.info({ event: "panel_mode_changed", mode });
    this.render();
    this.send(mode);
  }

  /** Posts `mode` and waits for its acknowledgement. */
  private send(mode: PanelMode): void {
    this.clearAck();
    if (!this.frame.post({ kind: "panel_mode", mode })) {
      return;
    }
    this.awaitedAck = mode;
    this.ackTimer = setTimeout(() => {
      this.clearAck();
      this.log.warn({ event: "panel_overlay_no_answer", mode });
      if (this.mode === mode && mode !== "interact") {
        this.mode = "interact";
        this.clearSelection();
        this.log.info({ event: "panel_mode_changed", mode: "interact" });
        this.frame.post({ kind: "panel_mode", mode: "interact" });
        this.render();
      }
      this.say(TEXT.overlayNoAnswer, "error");
    }, MODE_ACK_WAIT_MS);
  }
}
