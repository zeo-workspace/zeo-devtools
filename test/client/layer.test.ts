// @vitest-environment happy-dom
// Story 054, task 2.1 — the drawing layer shared by story 033's standalone picker and the panel
// overlay (src/client/layer.ts). Requirements: R2.3, R2.4 (Q2, Q19).
//
// Hostile halves first:
//   - R2.4: the layer lives in a CLOSED shadow root — the page cannot reach it through
//     `host.shadowRoot` — and a page rule hiding everything does not hide the highlight;
//   - `taggedTarget` returns the nearest tagged ancestor of the event's target, never an untagged
//     element and never a tagged element that merely sits elsewhere in the page.
import { afterEach, describe, expect, it } from "vitest";
import { createLayer, taggedTarget } from "../../src/client/layer.js";

afterEach(() => {
  document.head.replaceChildren();
  document.body.replaceChildren();
  for (const node of [...document.documentElement.children]) {
    if (node !== document.head && node !== document.body) {
      node.remove();
    }
  }
});

function tagged(tag: string, src: string | null, component?: string): HTMLElement {
  const el = document.createElement(tag);
  if (src !== null) {
    el.setAttribute("data-zeo-src", src);
  }
  if (component !== undefined) {
    el.setAttribute("data-zeo-c", component);
  }
  return el;
}

describe("the shadow root (R2.4)", () => {
  it("hostile: the page cannot open the layer's shadow root", () => {
    const layer = createLayer(document);
    expect(layer.host.isConnected).toBe(true);
    expect(layer.host.shadowRoot).toBeNull();
    layer.remove();
    expect(layer.host.isConnected).toBe(false);
  });

  it("hostile: a page rule hiding every element does not hide the highlight", () => {
    const style = document.createElement("style");
    style.textContent = "* { display: none !important; } div { border: 0 !important; }";
    document.head.append(style);
    const target = tagged("button", "src/App.tsx:12:7-14", "App");
    document.body.append(target);
    const layer = createLayer(document);
    layer.hover(target);
    expect(getComputedStyle(layer.parts.highlight).display).toBe("block");
    expect(layer.parts.tip.textContent).toBe("App · src/App.tsx:12");
  });
});

describe("taggedTarget", () => {
  it("hostile: an untagged element in a page with tagged elements elsewhere is null", () => {
    const elsewhere = tagged("p", "src/App.tsx:3:1-9");
    const plain = tagged("div", null);
    document.body.append(elsewhere, plain);
    let found: Element | null | undefined;
    plain.addEventListener("click", (e) => (found = taggedTarget(e)));
    plain.click();
    expect(found).toBeNull();
  });

  it("benign: the nearest tagged ancestor of the target", () => {
    const outer = tagged("section", "src/App.tsx:1:1-30");
    const inner = tagged("button", "src/App.tsx:12:7-14");
    const label = document.createElement("span");
    inner.append(label);
    outer.append(inner);
    document.body.append(outer);
    let found: Element | null | undefined;
    label.addEventListener("click", (e) => (found = taggedTarget(e)));
    label.click();
    expect(found).toBe(inner);
  });
});

describe("hover, marks and notices", () => {
  it("hover without a component shows the file and line only; hover(null) hides both", () => {
    const target = tagged("div", "src/Card.astro:4:2-9");
    document.body.append(target);
    const layer = createLayer(document);
    layer.hover(target);
    expect(layer.parts.tip.textContent).toBe("src/Card.astro:4");
    layer.hover(null);
    expect(layer.parts.highlight.style.display).toBe("none");
    expect(layer.parts.tip.style.display).toBe("none");
  });

  it("mark draws one box per element and replaces the previous ones", () => {
    const a = tagged("p", "src/A.tsx:1:1-2");
    const b = tagged("p", "src/A.tsx:2:1-2");
    document.body.append(a, b);
    const layer = createLayer(document);
    layer.mark([a, b]);
    expect(layer.parts.marks.children).toHaveLength(2);
    layer.mark([b]);
    expect(layer.parts.marks.children).toHaveLength(1);
    layer.mark([]);
    expect(layer.parts.marks.children).toHaveLength(0);
  });

  it("say shows its text in a status region", () => {
    const layer = createLayer(document);
    layer.say("This element has no source in this project");
    expect(layer.parts.toast.textContent).toBe("This element has no source in this project");
    expect(layer.parts.toast.getAttribute("role")).toBe("status");
    expect(layer.parts.toast.style.display).toBe("block");
    layer.hush();
    expect(layer.parts.toast.style.display).toBe("none");
    layer.remove();
  });
});
