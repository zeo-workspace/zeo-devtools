// The overlay the panel drives (story 054, R2–R4): started by entry.ts inside the panel's iframe,
// in place of story 033's standalone picker, with no shortcut, button or prompt (R2.1, R2.2).
//
// - Interact cancels nothing and draws nothing, so the app's own handlers run as they do without
//   the plugin (R3.1). It is the mode on start (R3.3).
// - The capture-phase listeners on `window` are registered once, at start, and return at once in
//   Interact. Registering them only on entering Edit would put them behind any capture listener the
//   app added on `window` meanwhile, which would then see the clicks Edit must keep (tech review
//   of 2.3). In Edit and Comment, pointer, mouse, click, double-click, auxiliary-click and
//   context-menu events are kept from the app (R4.2),
//   the tagged element under the pointer is highlighted with its component and `file:line` (R4.1),
//   and a click selects it (R4.3) — one element at a time (R4.6). An untagged element says so and
//   selects nothing (R4.4). Escape clears a selection; with none, it is the app's (R4.7).
// - A `panel_mode` first clears the selection (R4.8), then adds or removes the capture, and only
//   then answers `mode_applied`, so an Interact acknowledgement means the page is the app's again
//   (R3.2).
// - What it posts goes through panel-channel.ts to the panel's origin, checked against
//   `appToPanel`; a selection breaking a bound is not posted (R5.4). It never talks to Zeo: the
//   only route out of the page is the panel, which shows a selection and sends nothing (R4.9).
// - It runs in the app's page: every handler is guarded, nothing is thrown and nothing is logged
//   (R2.6).
import {
  APP_PROTOCOL,
  appToPanel,
  PANEL_MODES,
  type AppToPanel,
  type PanelMode,
} from "../contract-app.js";
import { COMPONENT_ATTR, createLayer, SRC_ATTR, taggedTarget, type Layer } from "./layer.js";
import { startPanelChannel } from "./panel-channel.js";

export interface PanelOverlayOptions {
  /** The panel page's origin; the overlay hears it alone and posts to it alone. */
  panelOrigin: string;
}

const NO_SOURCE = "This element has no source in this project";
/** The events a selection mode keeps from the app (R4.2), as story 033's picker does. */
const SWALLOWED = [
  "pointerdown",
  "mousedown",
  "pointerup",
  "mouseup",
  "dblclick",
  "auxclick",
  "contextmenu",
] as const;

const OVERLAY_KEY = Symbol.for("zeo-devtools.panel-overlay");
type OverlayHost = typeof globalThis & { [OVERLAY_KEY]?: () => void };

/** Runs `fn`, swallowing anything it throws: the page is the app's (R2.6). */
function guarded<A extends unknown[]>(fn: (...args: A) => void): (...args: A) => void {
  return (...args) => {
    try {
      fn(...args);
    } catch {
      // Nothing to throw into the app and nothing to write to its console.
    }
  };
}

/** The `element` of an `element_selected` for `target`, or `null` when it breaks a bound. */
function describeElement(
  target: Element,
  mode: "edit" | "comment",
): AppToPanel<"element_selected"> | null {
  const r = target.getBoundingClientRect();
  const component = target.getAttribute(COMPONENT_ATTR);
  const message: AppToPanel<"element_selected"> = {
    kind: "element_selected",
    mode,
    element: {
      src: target.getAttribute(SRC_ATTR) ?? "",
      ...(component === null ? {} : { component }),
      tag: target.tagName.toLowerCase(),
      rect: { x: r.x, y: r.y, width: r.width, height: r.height },
    },
  };
  return appToPanel.safeParse(message).success ? message : null;
}

/**
 * Starts the overlay and answers how to stop it. Starting again stops the previous copy first, so
 * a re-run client module never leaves two sets of listeners behind.
 */
export function startPanelOverlay(options: PanelOverlayOptions): () => void {
  const host = globalThis as OverlayHost;
  host[OVERLAY_KEY]?.();

  let mode: PanelMode = "interact";
  let selected: Element | null = null;
  /** Removes every listener the overlay added, on stop. */
  const lifetime = new AbortController();
  /** Drawn only once a selection mode needs it: Interact draws nothing (R3.1). */
  let layer: Layer | null = null;
  const drawing = (): Layer => (layer ??= createLayer(document));

  const channel = startPanelChannel({ panelOrigin: options.panelOrigin, onMode: (m) => apply(m) });

  const clearSelection = () => {
    selected = null;
    layer?.mark([]);
  };

  const select = (target: Element) => {
    if (mode === "interact") {
      return;
    }
    const message = describeElement(target, mode);
    if (message === null || !channel.post(message)) {
      return;
    }
    selected = target;
    drawing().mark([target]);
  };

  const ours = (event: Event) => layer?.ours(event) ?? false;
  /** Whether the overlay leaves `event` alone: Interact, or an event on the layer itself. */
  const passes = (event: Event) => mode === "interact" || ours(event);

  const swallow = (event: Event) => {
    if (!passes(event)) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
    }
  };

  const onClick = (event: MouseEvent) => {
    if (passes(event)) {
      return;
    }
    swallow(event);
    if (event.detail === 0) {
      // Enter or Space on a focused page control: not a selection.
      return;
    }
    const target = taggedTarget(event);
    if (target === null) {
      drawing().say(NO_SOURCE);
      return;
    }
    select(target);
  };

  const onKey = (event: KeyboardEvent) => {
    if (mode === "interact" || event.key !== "Escape" || event.isComposing || selected === null) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    clearSelection();
    channel.post({ kind: "selection_cleared" });
  };

  const redraw = () => {
    if (selected === null) {
      return;
    }
    if (!selected.isConnected) {
      // The app re-rendered the element away: the selection is gone on both sides.
      clearSelection();
      channel.post({ kind: "selection_cleared" });
      return;
    }
    layer?.mark([selected]);
  };

  const listen = () => {
    const at = { capture: true, signal: lifetime.signal };
    for (const type of SWALLOWED) {
      window.addEventListener(type, guarded(swallow), at);
    }
    window.addEventListener("click", guarded(onClick), at);
    window.addEventListener(
      "pointermove",
      guarded((event: PointerEvent) => {
        if (!passes(event)) {
          drawing().hover(taggedTarget(event));
        }
      }),
      at,
    );
    window.addEventListener("keydown", guarded(onKey), at);
    window.addEventListener("scroll", guarded(redraw), { ...at, passive: true });
    window.addEventListener("resize", guarded(redraw), { signal: lifetime.signal });
  };

  function apply(next: PanelMode): void {
    clearSelection();
    mode = next;
    if (next === "interact") {
      // Nothing of the overlay stays over the page: no highlight, no tip, no notice (R3.1).
      layer?.hover(null);
      layer?.hush();
    }
    channel.post({ kind: "mode_applied", mode: next });
  }

  const stop = () => {
    lifetime.abort();
    channel.stop();
    layer?.remove();
    layer = null;
    if (host[OVERLAY_KEY] === stop) {
      delete host[OVERLAY_KEY];
    }
  };
  host[OVERLAY_KEY] = stop;
  listen();
  channel.post({ kind: "overlay_ready", protocol: APP_PROTOCOL, modes: [...PANEL_MODES] });
  return stop;
}
