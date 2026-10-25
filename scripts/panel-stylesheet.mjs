// The panel page's one stylesheet, kept as parts under src/panel/styles/ so each stays under the
// 500-line rule (story 060, R5). The build concatenates them, byte for byte, into
// dist/panel/assets/style.css: the cascade order is the part order, and the page, its CSP and its
// single <link> do not change. The build script and test/build-panel.stylesheet.test.ts share this.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

/** The parts, in cascade order: the cut points are the section comments "controls" and "tool calls". */
export const STYLESHEET_PARTS = ["01-workbench.css", "02-thread.css", "03-content.css"];

export async function assembleStylesheet(dir, parts = STYLESHEET_PARTS) {
  const texts = [];
  for (const part of parts) {
    const path = join(dir, part);
    try {
      texts.push(await readFile(path, "utf8"));
    } catch (err) {
      throw new Error(`stylesheet part ${path} cannot be read`, { cause: err });
    }
  }
  // Prettier ends each part at its last rule, so the blank line between sections is put back here.
  return texts.join("\n");
}
