// The one client entry the plugin's virtual module calls (story 054, task 2.4; src/index.ts
// `load()`, which Astro's page script imports too). It picks the tool for where the page runs:
//
// - inside the devtools panel — the plugin passed the panel's origin AND the page is framed
//   (assumption A5: a cross-origin parent's origin cannot be read, so this is the strongest local
//   test) — the app bridge of story 055 and the panel overlay, and NOT story 033's picker: no
//   floating button, no shortcut, no send to Zeo's composer (R2.1, R2.2). A page framed by another
//   site gets an overlay that posts only to the panel's origin, so it delivers nothing;
// - anywhere else, the picker exactly as before, plus the bridge when a panel runs (R2.3).
import { framed, startBridge } from "./bridge.js";
import { mount, type ClientOptions } from "./index.js";
import { startPanelOverlay } from "./panel-overlay.js";

export interface EntryOptions {
  /** The picker's options, from the plugin's. */
  client: ClientOptions;
  /** The panel page's origin, when this dev server's panel runs. */
  panelOrigin?: string;
}

export function start(options: EntryOptions): void {
  const { client, panelOrigin } = options;
  if (panelOrigin !== undefined && framed()) {
    startBridge({ panelOrigin });
    startPanelOverlay({ panelOrigin });
    return;
  }
  mount(client);
  if (panelOrigin !== undefined) {
    startBridge({ panelOrigin });
  }
}
