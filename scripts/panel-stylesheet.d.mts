// Types for scripts/panel-stylesheet.mjs, which the build script runs under Node and the unit test
// imports (tsconfig has no allowJs).

/** The panel stylesheet's source parts under src/panel/styles/, in cascade order. */
export declare const STYLESHEET_PARTS: readonly string[];

/**
 * The parts in `dir`, concatenated in the order given, byte for byte. Rejects naming the path of
 * the first part that cannot be read.
 */
export declare function assembleStylesheet(dir: string, parts?: readonly string[]): Promise<string>;
