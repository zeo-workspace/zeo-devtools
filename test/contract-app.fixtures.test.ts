// Story 054, task 1.3 — the panel↔app fixtures both ends' tests read (Q14). Every file under
// `test/contract/app/valid/` must pass, and every file under `invalid/` must fail, the schema of
// its direction: `panelToApp` for `panel_mode`, `appToPanel` for every other kind (R5.1, R5.4,
// R5.7). An invalid file is named for the one rule it breaks.
//
// JSON has no NaN or Infinity, so a fixture may carry a top-level `"$nonFinite"` map of dotted
// paths to `"NaN"`, `"Infinity"` or `"-Infinity"`, written into the message before it is judged.
//
// Non-vacuous guard first: a missing or thin directory fails before any verdict is read, and
// story 055's v2 fixtures (test/contract-v2.test.ts) are left to their own suite.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { appToPanel, panelToApp } from "../src/contract-app.js";

const DIR = fileURLToPath(new URL("./contract/app/", import.meta.url));
const NON_FINITE: Record<string, number> = {
  NaN: Number.NaN,
  Infinity: Number.POSITIVE_INFINITY,
  "-Infinity": Number.NEGATIVE_INFINITY,
};

function setPath(target: Record<string, unknown>, path: string, value: number): void {
  const keys = path.split(".");
  let node = target;
  for (const key of keys.slice(0, -1)) {
    node = node[key] as Record<string, unknown>;
  }
  node[keys.at(-1)!] = value;
}

function load(verdict: "valid" | "invalid") {
  let names: string[];
  try {
    names = readdirSync(`${DIR}${verdict}/`).filter((f) => f.endsWith(".json"));
  } catch {
    names = [];
  }
  return names.sort().map((name) => {
    const raw = JSON.parse(readFileSync(`${DIR}${verdict}/${name}`, "utf8")) as Record<
      string,
      unknown
    >;
    const { $nonFinite, ...body } = raw;
    for (const [path, word] of Object.entries(($nonFinite ?? {}) as Record<string, string>)) {
      setPath(body, path, NON_FINITE[word]!);
    }
    return { name, body };
  });
}

const schemaFor = (body: Record<string, unknown>) =>
  body.kind === "panel_mode" ? panelToApp : appToPanel;

const valid = load("valid");
const invalid = load("invalid");

describe("test/contract/app fixtures", () => {
  it("guard: both directories hold enough fixtures to mean something", () => {
    expect(valid.length).toBeGreaterThanOrEqual(6);
    expect(invalid.length).toBeGreaterThanOrEqual(10);
  });

  it("guard: the files the plan names are there", () => {
    const names = new Set(invalid.map((f) => f.name.replace(/\.json$/, "")));
    for (const rule of [
      "src-1025-bytes",
      "src-two-byte-1050-bytes",
      "component-257-code-points",
      "tag-65-chars",
      "negative-width",
      "infinite-height",
      "nan-x",
      "unknown-mode",
      "extra-field",
      "send-kind",
      "cancel-kind",
    ]) {
      expect(names.has(rule), rule).toBe(true);
    }
  });

  it.each(invalid)("invalid/$name is refused", ({ body }) => {
    expect(schemaFor(body).safeParse(body).success).toBe(false);
  });

  it.each(valid)("valid/$name is accepted", ({ body }) => {
    expect(schemaFor(body).safeParse(body).success).toBe(true);
  });
});
