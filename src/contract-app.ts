// The panel↔app contract (story 054, R5): what the panel page may tell the app inside its iframe
// (`panelToApp`) and what that app may tell the panel (`appToPanel`). Both travel by
// `postMessage` between the panel's origin and the app's; each end checks the other's window and
// origin first (src/panel/app-bridge.ts, src/client/panel-channel.ts) and this schema last.
//
// - One list of modes, `PANEL_MODES`, is the source of both directions' `mode` fields (R5.5).
// - `APP_PROTOCOL` numbers the contract. It is raised when an existing kind changes shape; adding a
//   kind does not raise it (stories 056 and 057 add theirs here). An `overlay_ready` of another
//   protocol still parses, so the panel can say which side is out of date (R5.6).
// - Data only: no kind here sends, cancels, answers or opens anything in a thread, and none ever
//   may (story 055 R3.6, this story's R5.7). What the app says is shown to the operator, nothing
//   more.
// - Bounds (R5.4) are counted in the unit Zeo uses: `src` in UTF-8 bytes, `component` in code
//   points; a rectangle's size is finite and non-negative, its position may be negative.
//
// `app_location` moved here from contract-v2.ts unchanged (story 055); contract-v2.ts re-exports
// it, so 055's imports keep working. No Node API: the panel page and the client import it.
import { z } from "zod";
import { maxCodePoints, utf8Len, wellFormed } from "./contract-text.js";

/** The panel's modes, in the switcher's order. */
export const PANEL_MODES = ["interact", "edit", "comment"] as const;
export type PanelMode = (typeof PANEL_MODES)[number];
/** The modes in which a click selects an element instead of reaching the app. */
export const SELECTION_MODES = ["edit", "comment"] as const satisfies readonly PanelMode[];

/** The contract's number; see the header for when it changes. */
export const APP_PROTOCOL = 1;

/** An `app_location`'s `href`, in UTF-8 bytes; the app bridge drops a longer one. */
export const MAX_APP_HREF_BYTES = 2048;
/** An `app_location`'s `title`, in code points; the app bridge cuts a longer one. */
export const MAX_APP_TITLE_CHARS = 512;
/** A selected element's `data-zeo-src`, in UTF-8 bytes. */
export const MAX_ELEMENT_SRC_BYTES = 1024;
/** A selected element's `data-zeo-c`, in code points. */
export const MAX_ELEMENT_COMPONENT_CHARS = 256;
/** A selected element's tag name, in code points. */
export const MAX_ELEMENT_TAG_CHARS = 64;
/** An `overlay_ready`'s `modes`: how many, and how long each. A later protocol may add modes. */
const MAX_READY_MODES = 16;
const MAX_READY_MODE_CHARS = 32;

const mode = z.enum(PANEL_MODES);

// ---------------------------------------------------------------------------------------------
// Panel → app

const panelSchemas = {
  /** The switcher's mode; the overlay answers `mode_applied` once it holds (R1.2, R3.2). */
  panel_mode: z.strictObject({ kind: z.literal("panel_mode"), mode }),
};

export const panelToApp = z.discriminatedUnion("kind", [panelSchemas.panel_mode]);
export type PanelToApp = z.infer<typeof panelToApp>;
export const PANEL_TO_APP_KINDS = Object.keys(panelSchemas) as Array<keyof typeof panelSchemas>;

// ---------------------------------------------------------------------------------------------
// App → panel

const appHref = wellFormed()
  .refine((h) => utf8Len(h) <= MAX_APP_HREF_BYTES, {
    message: `href longer than ${MAX_APP_HREF_BYTES} bytes`,
  })
  .refine((h) => /^https?:\/\//i.test(h), { message: "href is http: or https:" });

/** zod 4's `number` refuses NaN and ±Infinity already; a size is also non-negative. */
const size = z.number().min(0);

/** The element a click selected, as the overlay reads it from the page (R4.3). */
export const selectedElement = z.strictObject({
  src: wellFormed().refine((s) => s !== "" && utf8Len(s) <= MAX_ELEMENT_SRC_BYTES, {
    message: `src is 1 to ${MAX_ELEMENT_SRC_BYTES} bytes`,
  }),
  component: maxCodePoints(MAX_ELEMENT_COMPONENT_CHARS).optional(),
  tag: maxCodePoints(MAX_ELEMENT_TAG_CHARS).refine((t) => t !== "", { message: "tag is empty" }),
  rect: z.strictObject({ x: z.number(), y: z.number(), width: size, height: size }),
});
export type SelectedElement = z.infer<typeof selectedElement>;

const appSchemas = {
  /** Where the app is, so the panel can show it (story 055). */
  app_location: z.strictObject({
    kind: z.literal("app_location"),
    href: appHref,
    title: maxCodePoints(MAX_APP_TITLE_CHARS),
  }),
  /** The overlay runs in this page and speaks `protocol` (R2.1). */
  overlay_ready: z.strictObject({
    kind: z.literal("overlay_ready"),
    protocol: z.int(),
    modes: z.array(maxCodePoints(MAX_READY_MODE_CHARS)).max(MAX_READY_MODES),
  }),
  /** The overlay now holds `mode` — its capture added or removed (R3.2). */
  mode_applied: z.strictObject({ kind: z.literal("mode_applied"), mode }),
  /** A click in Edit or Comment selected this element (R4.3). */
  element_selected: z.strictObject({
    kind: z.literal("element_selected"),
    mode: z.enum(SELECTION_MODES),
    element: selectedElement,
  }),
  /** Escape cleared the selection in the page (R4.7). */
  selection_cleared: z.strictObject({ kind: z.literal("selection_cleared") }),
};

/** No kind here maps to a thread action, and none ever may (R5.7). */
export const appToPanel = z.discriminatedUnion("kind", [
  appSchemas.app_location,
  appSchemas.overlay_ready,
  appSchemas.mode_applied,
  appSchemas.element_selected,
  appSchemas.selection_cleared,
]);
export type AppKind = keyof typeof appSchemas;
export const APP_KINDS = Object.keys(appSchemas) as AppKind[];
/** One app message; `AppToPanel<"element_selected">` narrows it to a kind. */
export type AppToPanel<K extends AppKind = AppKind> = Extract<
  z.infer<typeof appToPanel>,
  { kind: K }
>;
