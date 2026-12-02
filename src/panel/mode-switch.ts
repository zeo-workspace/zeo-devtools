// The panel's mode switcher (story 054, R1.1, R1.3): Interact, Edit and Comment in the app pane's
// bar, as a WAI-ARIA radio group (APG "Radio Group", roving tabindex): Tab reaches the checked
// option only; the arrow keys move to the next enabled option, wrapping, and select it; Space
// selects the focused one. A disabled option is skipped and never checked. Which mode is checked
// and which are enabled is overlay-link.ts's decision, given through `render`; a choice only
// reports itself through `onChoose`. Styles live in styles/, built into the one style.css: the
// page's CSP refuses inline style.
import { PANEL_MODES, type PanelMode } from "../contract-app.js";
import { TEXT } from "./text.js";

export interface ModeSwitchState {
  mode: PanelMode;
  /** The modes that can be chosen now. */
  enabled: ReadonlySet<PanelMode>;
  /** The whole switcher is off (the panel server stopped, R1.8). */
  disabled: boolean;
}

const LABELS: Record<PanelMode, string> = {
  interact: TEXT.modeInteract,
  edit: TEXT.modeEdit,
  comment: TEXT.modeComment,
};

const NEXT_KEYS = new Set(["ArrowRight", "ArrowDown"]);
const PREVIOUS_KEYS = new Set(["ArrowLeft", "ArrowUp"]);

export class ModeSwitch {
  readonly element: HTMLElement;
  private readonly options = new Map<PanelMode, HTMLButtonElement>();
  private state: ModeSwitchState = {
    mode: "interact",
    enabled: new Set<PanelMode>(["interact"]),
    disabled: false,
  };

  constructor(
    doc: Document,
    private readonly onChoose: (mode: PanelMode) => void,
  ) {
    this.element = doc.createElement("div");
    this.element.className = "mode-switch";
    this.element.setAttribute("role", "radiogroup");
    this.element.setAttribute("aria-label", TEXT.modeSwitchLabel);
    for (const mode of PANEL_MODES) {
      const option = doc.createElement("button");
      option.type = "button";
      option.className = "mode-option";
      option.setAttribute("role", "radio");
      option.textContent = LABELS[mode];
      option.addEventListener("click", () => this.choose(mode));
      option.addEventListener("keydown", (event) => this.onKey(event, mode));
      this.options.set(mode, option);
      this.element.append(option);
    }
    this.render(this.state);
  }

  render(state: ModeSwitchState): void {
    this.state = state;
    for (const [mode, option] of this.options) {
      const checked = mode === state.mode;
      option.setAttribute("aria-checked", String(checked));
      option.tabIndex = checked ? 0 : -1;
      option.disabled = state.disabled || !state.enabled.has(mode);
    }
    // A focused option that just became disabled would drop keyboard focus to the page: move it
    // to the checked option, the one Tab reaches (tech review of 3.1).
    const focused = [...this.options.values()].find((o) => o === o.ownerDocument.activeElement);
    const checked = this.options.get(state.mode);
    if (focused?.disabled === true && checked !== undefined && !checked.disabled) {
      checked.focus();
    }
  }

  private usable(mode: PanelMode): boolean {
    return !this.state.disabled && this.state.enabled.has(mode);
  }

  private choose(mode: PanelMode): void {
    if (mode !== this.state.mode && this.usable(mode)) {
      this.onChoose(mode);
    }
  }

  private onKey(event: KeyboardEvent, from: PanelMode): void {
    const step = NEXT_KEYS.has(event.key) ? 1 : PREVIOUS_KEYS.has(event.key) ? -1 : 0;
    if (event.key === " ") {
      event.preventDefault();
      this.choose(from);
      return;
    }
    if (step === 0) {
      return;
    }
    event.preventDefault();
    const at = PANEL_MODES.indexOf(from);
    for (let i = 1; i < PANEL_MODES.length; i++) {
      const next = PANEL_MODES[(at + step * i + PANEL_MODES.length) % PANEL_MODES.length]!;
      if (this.usable(next)) {
        this.choose(next);
        this.options.get(next)?.focus();
        return;
      }
    }
  }
}
