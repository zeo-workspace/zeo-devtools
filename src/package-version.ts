// This package's own version, read from its package.json at run time: `dist/` and `src/` both sit
// one level below it, and npm always ships package.json. The panel server says it in every panel
// hello (`panel_version`, patch 0063), so Zeo knows the panel reads a tool call's kind and
// parameters (audit 2026-12-05). Node only: the panel page never imports it.
import { readFileSync } from "node:fs";

/** `X.Y.Z` with an optional pre-release or build suffix, as npm writes it. */
const SEMVER = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]{1,40})?$/;

/**
 * The `version` of the package.json one directory up from this module, or `undefined` when it
 * cannot be read or is not a version — then the hello carries none, and Zeo treats the panel as
 * 0.3.0 (sent no parameters, offered no Allow always), the safe side. Never throws.
 */
export function readPackageVersion(
  url: URL = new URL("../package.json", import.meta.url),
): string | undefined {
  try {
    const pkg: unknown = JSON.parse(readFileSync(url, "utf8"));
    const version =
      typeof pkg === "object" && pkg !== null ? (pkg as { version?: unknown }).version : undefined;
    return typeof version === "string" && SEMVER.test(version) ? version : undefined;
  } catch {
    return undefined;
  }
}

/** This package's version, read once; see {@link readPackageVersion}. */
export const PACKAGE_VERSION = readPackageVersion();
