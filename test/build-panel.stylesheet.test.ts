// Story 060, task 3.1 — the panel's one stylesheet is assembled from parts under src/panel/styles/,
// each under the 500-line rule (Q12), into dist/panel/assets/style.css. Requirements: R5.1, R5.2
// (Q4). Byte identity with story/054's src/panel/style.css is checked once, by `cmp` on the build
// output (tasks.md 3.1 Validation); here the assembly itself is pinned: one blank line between
// parts and nothing else (Prettier strips a part's trailing blank line, so the separator lives in
// the assembly), the declared order kept, and a missing part fails naming its path.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assembleStylesheet, STYLESHEET_PARTS } from "../scripts/panel-stylesheet.mjs";

const STYLES = join(import.meta.dirname, "..", "src", "panel", "styles");

let scratch: string | undefined;
afterEach(async () => {
  if (scratch !== undefined) {
    await rm(scratch, { recursive: true, force: true });
    scratch = undefined;
  }
});

describe("the panel stylesheet assembly (R5.1)", () => {
  it("declares three parts, each present and under 500 lines", async () => {
    expect(STYLESHEET_PARTS).toEqual(["01-workbench.css", "02-thread.css", "03-content.css"]);
    for (const part of STYLESHEET_PARTS) {
      const text = await readFile(join(STYLES, part), "utf8");
      expect(text.split("\n").length - 1).toBeLessThan(500);
    }
  });

  it("is the parts in the declared order, one blank line between them, nothing else added", async () => {
    const parts = await Promise.all(STYLESHEET_PARTS.map((p) => readFile(join(STYLES, p), "utf8")));
    expect(await assembleStylesheet(STYLES)).toBe(parts.join("\n"));
  });

  it("follows the order it is given: swapping two parts changes the output", async () => {
    const [a, b, c] = STYLESHEET_PARTS;
    const swapped = await assembleStylesheet(STYLES, [b, a, c]);
    expect(swapped).not.toBe(await assembleStylesheet(STYLES));
    expect(swapped.length).toBe((await assembleStylesheet(STYLES)).length);
  });
});

describe("a missing part (R5.2)", () => {
  it("hostile: fails naming the part's path", async () => {
    scratch = await mkdtemp(join(tmpdir(), "zd060-styles-"));
    await writeFile(join(scratch, "01-workbench.css"), "a {}\n");
    await expect(
      assembleStylesheet(scratch, ["01-workbench.css", "02-thread.css"]),
    ).rejects.toThrow(join(scratch, "02-thread.css"));
  });
});
