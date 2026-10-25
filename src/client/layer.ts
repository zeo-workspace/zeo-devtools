// The drawing layer the in-page tools share (story 054, task 2.1): story 033's standalone picker
// (index.ts) and the panel overlay (panel-overlay.ts). It was cut out of index.ts unchanged so both
// draw the same highlight, tip, marks and notice. Everything it draws lives in one closed shadow
// root, so the page's CSS cannot reach it and its CSS cannot reach the page (033 R2.7, 054 R2.4).
export const SRC_ATTR = "data-zeo-src";
export const COMPONENT_ATTR = "data-zeo-c";
const TOAST_MS = 4000;

const STYLE = `
:host { all: initial; }
.layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483647;
  font: 12px/1.4 system-ui, sans-serif; color: #f5f5f5; }
.button, .send, .stop { pointer-events: auto; border: 0; border-radius: 6px; cursor: pointer;
  font: inherit; padding: 6px 10px; background: #1f2937; color: #f5f5f5;
  box-shadow: 0 2px 8px rgba(0,0,0,.35); }
.button { position: fixed; touch-action: none; user-select: none; }
.button[aria-pressed="true"] { background: #2563eb; }
.bar { position: fixed; display: flex; gap: 6px; pointer-events: none; }
.send { background: #2563eb; }
.stop { background: #b91c1c; }
.highlight { position: fixed; border: 2px solid #2563eb; background: rgba(37,99,235,.12);
  border-radius: 2px; display: none; }
.picked { position: fixed; border: 2px dashed #f59e0b; border-radius: 2px; }
.tip { position: fixed; display: none; background: #111827; padding: 3px 6px; border-radius: 4px;
  white-space: nowrap; }
.toast { position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%); display: none;
  background: #111827; padding: 8px 12px; border-radius: 6px; max-width: 80vw; }
[hidden] { display: none !important; }
`;

/** A child of `parent` with `className`, created in `parent`'s document. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  parent: Node,
): HTMLElementTagNameMap[K] {
  const doc = parent.ownerDocument ?? (parent as Document);
  const node = doc.createElement(tag);
  node.className = className;
  parent.appendChild(node);
  return node;
}

export function place(node: HTMLElement, rect: DOMRect) {
  node.style.left = `${rect.left}px`;
  node.style.top = `${rect.top}px`;
  node.style.width = `${rect.width}px`;
  node.style.height = `${rect.height}px`;
}

/** The nearest element on the event's path that carries a source, or `null`. */
export function taggedTarget(event: Event): Element | null {
  return (
    event
      .composedPath()
      .find((node): node is Element => node instanceof Element && node.hasAttribute(SRC_ATTR)) ??
    null
  );
}

/** What the tip says for a tagged element: `Component · file:line`, or `file:line`. */
export function sourceLabel(target: Element): string {
  const src = target.getAttribute(SRC_ATTR) ?? "";
  const component = target.getAttribute(COMPONENT_ATTR);
  const where = src.replace(/:(\d+):\d+-\d+$/, ":$1");
  return component ? `${component} · ${where}` : where;
}

/** Mounts the layer on `doc`'s root element and answers its parts and drawing calls. */
export function createLayer(doc: Document) {
  const host = doc.createElement("div");
  const root = host.attachShadow({ mode: "closed" });
  el("style", "", root).textContent = STYLE;
  const layer = el("div", "layer", root);
  const highlight = el("div", "highlight", layer);
  const marks = el("div", "", layer);
  const tip = el("div", "tip", layer);
  const toast = el("div", "toast", layer);
  toast.setAttribute("role", "status");
  doc.documentElement.appendChild(host);
  let toastTimer: ReturnType<typeof setTimeout> | undefined;

  return {
    host,
    parts: { layer, highlight, marks, tip, toast },
    /** Whether `event` happened on the layer itself (its button, its bar). */
    ours: (event: Event) => event.composedPath().includes(host),
    /** Highlights `target` with its tip, or hides both. */
    hover(target: Element | null) {
      if (target === null) {
        highlight.style.display = "none";
        tip.style.display = "none";
        return;
      }
      const rect = target.getBoundingClientRect();
      place(highlight, rect);
      highlight.style.display = "block";
      tip.textContent = sourceLabel(target);
      tip.style.left = `${Math.max(4, rect.left)}px`;
      tip.style.top = `${rect.top > 28 ? rect.top - 24 : rect.bottom + 4}px`;
      tip.style.display = "block";
    },
    /** Draws one mark per element, replacing the previous marks. */
    mark(nodes: readonly Element[]) {
      marks.replaceChildren();
      for (const node of nodes) {
        place(el("div", "picked", marks), node.getBoundingClientRect());
      }
    },
    /** Shows a notice for a few seconds. */
    say(message: string) {
      toast.textContent = message;
      toast.style.display = "block";
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => (toast.style.display = "none"), TOAST_MS);
    },
    /** Hides the notice now. */
    hush() {
      clearTimeout(toastTimer);
      toast.style.display = "none";
    },
    remove() {
      clearTimeout(toastTimer);
      host.remove();
    },
  };
}
export type Layer = ReturnType<typeof createLayer>;
