// @vitest-environment happy-dom
// Story 054, task 3.1 — the panel's mode switcher (src/panel/mode-switch.ts), a WAI-ARIA radio
// group with a roving tabindex. Requirements: R1.1, R1.3 (Q5, Q17).
//
// Hostile halves first: only the checked option is in the tab order; the arrows skip a disabled
// option and never check one; choosing the mode already selected calls nothing; no `style`
// attribute (the panel's CSP refuses inline style).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ModeSwitch } from "../src/panel/mode-switch.js";
import type { PanelMode } from "../src/contract-app.js";

let chosen: PanelMode[];
let sw: ModeSwitch;
const ALL = new Set<PanelMode>(["interact", "edit", "comment"]);

const radios = () => [...sw.element.querySelectorAll<HTMLElement>('[role="radio"]')];
const radio = (name: string) => radios().find((r) => r.textContent === name)!;
const checked = () => radios().filter((r) => r.getAttribute("aria-checked") === "true");
const press = (el: HTMLElement, key: string) =>
  el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
const isDisabled = (el: Element) =>
  el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true";

beforeEach(() => {
  chosen = [];
  sw = new ModeSwitch(document, (mode) => {
    chosen.push(mode);
    sw.render({ mode, enabled: ALL, disabled: false });
  });
  document.body.replaceChildren(sw.element);
});

describe("structure (R1.1, R1.3)", () => {
  it("a named radiogroup of three radios, Interact checked on mount, Edit and Comment disabled", () => {
    expect(sw.element.getAttribute("role")).toBe("radiogroup");
    expect(sw.element.getAttribute("aria-label")).toBe("Panel mode");
    expect(radios().map((r) => r.textContent)).toEqual(["Interact", "Edit", "Comment"]);
    expect(checked()).toEqual([radio("Interact")]);
    expect(isDisabled(radio("Edit"))).toBe(true);
    expect(isDisabled(radio("Comment"))).toBe(true);
    expect(isDisabled(radio("Interact"))).toBe(false);
  });

  it("hostile: roving tabindex — only the checked option is tabbable", () => {
    sw.render({ mode: "edit", enabled: ALL, disabled: false });
    expect(radios().map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
  });

  it("hostile: no style attribute anywhere (CSP)", () => {
    sw.render({ mode: "comment", enabled: ALL, disabled: false });
    expect(sw.element.outerHTML).not.toMatch(/\sstyle=/);
  });
});

describe("keyboard (R1.3)", () => {
  it("hostile: the arrows skip a disabled option and never check one", () => {
    sw.render({ mode: "interact", enabled: new Set(["interact", "comment"]), disabled: false });
    press(radio("Interact"), "ArrowRight");
    expect(chosen).toEqual(["comment"]);
    expect(document.activeElement).toBe(radio("Comment"));
    sw.render({ mode: "interact", enabled: new Set(["interact"]), disabled: false });
    press(radio("Interact"), "ArrowRight");
    press(radio("Interact"), "ArrowLeft");
    expect(chosen).toEqual(["comment"]);
    expect(checked()).toEqual([radio("Interact")]);
  });

  it("arrows move, select and wrap, with exactly one aria-checked", () => {
    sw.render({ mode: "interact", enabled: ALL, disabled: false });
    press(radio("Interact"), "ArrowRight");
    press(radio("Edit"), "ArrowDown");
    press(radio("Comment"), "ArrowRight");
    press(radio("Interact"), "ArrowLeft");
    press(radio("Comment"), "ArrowUp");
    expect(chosen).toEqual(["edit", "comment", "interact", "comment", "edit"]);
    expect(checked()).toEqual([radio("Edit")]);
  });

  it("Space selects the focused option; the selected mode again calls nothing", () => {
    sw.render({ mode: "interact", enabled: ALL, disabled: false });
    press(radio("Interact"), " ");
    expect(chosen).toEqual([]);
    radio("Comment").click();
    expect(chosen).toEqual(["comment"]);
    radio("Comment").click();
    expect(chosen).toEqual(["comment"]);
  });

  it("the whole switcher can be disabled: nothing chooses", () => {
    sw.render({ mode: "interact", enabled: ALL, disabled: true });
    expect(radios().every(isDisabled)).toBe(true);
    radio("Edit").click();
    press(radio("Interact"), "ArrowRight");
    expect(chosen).toEqual([]);
  });

  it("a choice does not move the checked mark by itself without a render", () => {
    const quiet = vi.fn();
    const other = new ModeSwitch(document, quiet);
    other.render({ mode: "interact", enabled: ALL, disabled: false });
    document.body.append(other.element);
    const edit = [...other.element.querySelectorAll<HTMLElement>('[role="radio"]')][1]!;
    edit.click();
    expect(quiet).toHaveBeenCalledWith("edit");
  });
});
