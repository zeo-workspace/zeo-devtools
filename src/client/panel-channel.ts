// The client end of the panel↔app wire (story 054, R5.2, R5.4, R2.6). The panel overlay
// (panel-overlay.ts) hears the panel's mode through it and tells the panel what it did.
//
// - Receiving: a message counts only when `event.source` is `window.parent`, `event.origin` is
//   exactly the panel's origin the plugin passed in, and `panelToApp` accepts its data. A script
//   in the app, a popup, a frame of the panel's origin that is not the parent, another port: all
//   ignored, and without a console line — the page is the app's, and its console is too.
// - Posting: every message is checked against `appToPanel` before it goes, so a bound broken on
//   this side never reaches the panel (R5.4), and goes to the panel's origin only, never `*`.
// - Nothing here throws into the app's page (R2.6).
import { appToPanel, panelToApp, type AppToPanel, type PanelMode } from "../contract-app.js";

export interface PanelChannelOptions {
  /** The panel page's origin, `http://<host>:<panelPort>`. */
  panelOrigin: string;
  /** Called with each accepted `panel_mode`. */
  onMode(mode: PanelMode): void;
}

export interface PanelChannel {
  /** Posts `message` to the panel; `false` when it was refused or could not go. */
  post(message: AppToPanel): boolean;
  stop(): void;
}

export function startPanelChannel(options: PanelChannelOptions): PanelChannel {
  const { panelOrigin, onMode } = options;
  const lifetime = new AbortController();

  const onMessage = (event: MessageEvent) => {
    try {
      if (event.source !== window.parent || event.origin !== panelOrigin) {
        return;
      }
      const parsed = panelToApp.safeParse(event.data);
      if (parsed.success) {
        onMode(parsed.data.mode);
      }
    } catch {
      // A value zod cannot walk, or the overlay failing on a mode: nothing to throw into the app.
    }
  };
  window.addEventListener("message", onMessage, { signal: lifetime.signal });

  return {
    post(message) {
      try {
        if (lifetime.signal.aborted || !appToPanel.safeParse(message).success) {
          return false;
        }
        window.parent.postMessage(message, panelOrigin);
        return true;
      } catch {
        // The panel went away: nothing to tell, nothing to throw.
        return false;
      }
    },
    stop: () => lifetime.abort(),
  };
}
