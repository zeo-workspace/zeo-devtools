// Story 060, task 2.2 — GHSA-gfr2-rv44-r23c: markdown-it 15.0.2 renders a link reference definition
// whose title is never closed in O(n²) (continuation lines appended with `str +=`, then flattened
// on every read). markdown-it is bundled into the panel page, which renders model output, so a
// prompt-injected reply could hang the panel tab. Requirements: R3.3, R4.6 (Q5).
//
// The size and bound come from a measurement on this host through `renderMarkdown`
// (.epico/stories/060-…/.draft/markdown-timing.txt): at 100 000 lines 15.0.2 took 1159–1348 ms and
// 15.0.3 about 65 ms. The bound sits a third of the way from the fixed time to 15.0.2's.
//
// The fastest of three renders is what is bounded (story 075): inside the parallel suite one
// render took 160-343 ms, and once 516 ms, against 76-108 ms alone (2026-12-02, 5 x 5 renders
// each way on the build host). Contention only adds time, so the fastest render filters it out,
// while a quadratic renderer is slow on every one.
//
// Hostile half: the same input, carrying markup in its title, still renders as escaped text.
import { describe, expect, it } from "vitest";
import { renderMarkdown } from "../src/panel/markdown.js";

const LINES = 100_000;
const BOUND_MS = 400;
const RENDERS = 3;
const unclosedTitle = (head: string) => `[a]: /u "${head}` + "x\n".repeat(LINES);

describe("an unclosed reference-definition title renders in linear time (R3.3)", () => {
  it(
    `hostile: ${LINES} continuation lines render under ${BOUND_MS} ms (fastest of ${RENDERS})`,
    { timeout: 30_000 },
    () => {
      renderMarkdown('[w]: /u "warm\n'.repeat(50));
      const input = unclosedTitle("");
      const times: number[] = [];
      for (let i = 0; i < RENDERS; i++) {
        const started = performance.now();
        renderMarkdown(input);
        times.push(performance.now() - started);
      }
      expect(Math.min(...times)).toBeLessThan(BOUND_MS);
    },
  );

  it("hostile: markup inside that title is still escaped text (R4.6)", { timeout: 30_000 }, () => {
    const html = renderMarkdown(unclosedTitle("<img src=x onerror=alert(1)>"));
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });
});
