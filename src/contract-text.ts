// String measures shared by the wire contracts (contract-v2.ts, contract-app.ts). Rust counts a
// `String`'s limit in UTF-8 bytes and a `char` limit in code points, so these are the only two
// units any bound here uses. No Node API: the panel page and the in-app client import it too.
import { z } from "zod";

const encoder = new TextEncoder();

/** UTF-8 bytes, the unit Rust's `String::len` counts. */
export const utf8Len = (s: string): number => encoder.encode(s).length;

/** Unicode code points, the unit Rust counts as `char`. */
export const codePoints = (s: string): number => [...s].length;

/**
 * A string Zeo can decode: no lone UTF-16 surrogate. `JSON.stringify` writes one as a `\uD800`
 * escape, which serde_json refuses, so Zeo would answer the whole message `bad_request`.
 */
export const wellFormed = () =>
  z.string().refine((s) => s.isWellFormed(), { message: "contains a lone UTF-16 surrogate" });

/** A well-formed string of at most `max` code points. */
export const maxCodePoints = (max: number) =>
  wellFormed().refine((s) => codePoints(s) <= max, { message: `longer than ${max} characters` });
