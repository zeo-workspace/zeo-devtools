// Story 060, task 2.1 — GHSA-mrhx-c7xc-m3w5 ("Zod can exhaust memory while validating oversized
// constrained collections") reaches this contract: `appToPanel` is parsed from `postMessage` data,
// which carries no byte cap (src/client/panel-channel.ts, src/panel/app-bridge.ts, …).
// Requirements: R1.1, R3.1 (Q5).
//
// zod 4.6.6 checks an array's upper size bound before it parses any element (`capSize` in
// zod/src/v4/core/schemas.ts), so an oversized `modes` yields one `too_big` issue. zod 4.6.5
// parsed every element first and kept one issue per bad element: 100 000 of them here.
//
// Hostile half: the bound still admits the legal maximum, and one past it is still refused.
import { describe, expect, it } from "vitest";
import { APP_PROTOCOL, appToPanel } from "../src/contract-app.js";

// src/contract-app.ts `MAX_READY_MODES` (not exported).
const MAX_READY_MODES = 16;
const HUGE = 100_000;

const ready = (modes: unknown[]) => ({ kind: "overlay_ready", protocol: APP_PROTOCOL, modes });

describe("an oversized overlay_ready is refused before its elements are parsed (R3.1)", () => {
  it("hostile: 100 000 malformed modes give one too_big issue, not one per element", () => {
    const result = appToPanel.safeParse(ready(new Array<unknown>(HUGE).fill(0)));
    expect(result.success).toBe(false);
    expect(result.error?.issues).toHaveLength(1);
    expect(result.error?.issues[0]).toMatchObject({ code: "too_big", path: ["modes"] });
  });

  it("hostile: 100 000 well-shaped modes give the same single too_big issue", () => {
    const result = appToPanel.safeParse(ready(new Array<unknown>(HUGE).fill("edit")));
    expect(result.success).toBe(false);
    expect(result.error?.issues).toHaveLength(1);
    expect(result.error?.issues[0]).toMatchObject({ code: "too_big", path: ["modes"] });
  });

  it("one past the bound is refused with too_big", () => {
    const result = appToPanel.safeParse(
      ready(new Array<unknown>(MAX_READY_MODES + 1).fill("edit")),
    );
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.code)).toEqual(["too_big"]);
  });

  it("exactly the bound is still accepted", () => {
    expect(
      appToPanel.safeParse(ready(new Array<unknown>(MAX_READY_MODES).fill("edit"))).success,
    ).toBe(true);
  });
});
