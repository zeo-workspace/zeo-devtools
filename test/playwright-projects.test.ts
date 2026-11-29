// Story 075, R2.1: Chromium is the only browser the suite runs. Firefox was discontinued for the
// browser tooling on 2026-10-25 (operator), so a second Playwright project would only keep a
// browser build nobody maintains in the install and the CI matrix.
import { describe, expect, it } from "vitest";

import config from "../playwright.config.js";

describe("Playwright projects (R2.1)", () => {
  it("exactly one project, named chromium", () => {
    expect(config.projects?.map((project) => project.name)).toEqual(["chromium"]);
  });

  it("no project runs Firefox", () => {
    for (const project of config.projects ?? []) {
      expect(project.use?.browserName ?? "chromium").not.toBe("firefox");
      expect(project.use?.defaultBrowserType ?? "chromium").not.toBe("firefox");
    }
  });
});
