/**
 * Minified bundles: committed third-party or build output (jQuery, plugins,
 * built front ends), never code to map. The inventory gives them role
 * `generated`; the call graph leaves them out unless `--include-minified`.
 */

import { extname } from "node:path";
import type { FileRole } from "../schema/index.js";

/**
 * Roles the call graph and the components phase never parse: build output,
 * bundles and served assets. `--include-minified` brings minified ones back
 * into the call graph.
 */
export const UNMAPPED_ROLES: ReadonlySet<FileRole> = new Set<FileRole>(["generated", "asset"]);

/** Names that mark a minified file or a bundle's source map. */
const MINIFIED_NAME_PATTERNS: readonly RegExp[] = [
  /\.min\.(?:js|mjs|cjs|css)$/i,
  /-min\.js$/i,
  /\.bundle\.js$/i,
  /\.(?:js|mjs|cjs|css)\.map$/i,
];

/** Extensions whose content is checked for a minified line when the name does not say. */
const MINIFIED_CONTENT_EXTENSIONS = new Set([".js", ".mjs", ".cjs", ".css"]);

/** Bytes of a file's start the content check reads. */
export const MINIFIED_HEAD_BYTES = 64 * 1024;

/** A line longer than this many characters (the head decoded as UTF-8, not bytes) counts as a long line. */
export const MINIFIED_LINE_CHARS = 2000;

/**
 * Share of the head's characters that long lines must fill to mark the file
 * minified. A bundle is long almost everywhere, so one long line among
 * hand-written code (an inline data URI, SVG or JSON blob) stays under half; a
 * short licence banner before one huge line is still over it. Half leaves a
 * wide margin on both sides.
 */
export const MINIFIED_LONG_LINE_SHARE = 0.5;

/**
 * A long line counts toward {@link MINIFIED_LONG_LINE_SHARE} only while spaces
 * and tabs are under this share of it. A minifier drops every optional space:
 * real bundles and minified CSS measure 0.2–2.6%, the rest being the spaces
 * inside string literals and after keywords. A hand-written data line keeps its
 * separators (`"FR", "DE"` is one space in eight characters), so a file that is
 * mostly one array literal stays source. A compact line with no spaces, such as
 * pasted JSON or a base64 blob, still counts.
 */
export const MINIFIED_MAX_SPACE_SHARE = 0.08;

/** Rules that decide minified files, for cache fingerprints. */
export const MINIFIED_RULES = {
  names: MINIFIED_NAME_PATTERNS.map((p) => p.source),
  contentExtensions: [...MINIFIED_CONTENT_EXTENSIONS],
  headBytes: MINIFIED_HEAD_BYTES,
  lineChars: MINIFIED_LINE_CHARS,
  headEncoding: "utf8",
  longLineShare: MINIFIED_LONG_LINE_SHARE,
  maxSpaceShare: MINIFIED_MAX_SPACE_SHARE,
} as const;

/** True when the name marks `filePath` minified (`*.min.js`, `*-min.js`, `*.bundle.js`, a source map). */
export function isMinifiedName(filePath: string): boolean {
  return MINIFIED_NAME_PATTERNS.some((p) => p.test(filePath));
}

/** True when the content check applies to `filePath` (JS or CSS). */
export function checksMinifiedContent(filePath: string): boolean {
  return MINIFIED_CONTENT_EXTENSIONS.has(extname(filePath).toLowerCase());
}

/**
 * True when lines longer than {@link MINIFIED_LINE_CHARS}, each with spaces and
 * tabs under {@link MINIFIED_MAX_SPACE_SHARE} of it, fill at least
 * {@link MINIFIED_LONG_LINE_SHARE} of the first {@link MINIFIED_HEAD_BYTES}.
 */
export function hasMinifiedLine(head: Buffer | string): boolean {
  const text = typeof head === "string"
    ? head.slice(0, MINIFIED_HEAD_BYTES)
    // Characters, not bytes: one line of 700 CJK characters is over 2,000
    // bytes. A character cut at the head's end decodes as one replacement.
    : head.subarray(0, MINIFIED_HEAD_BYTES).toString("utf8");
  let longChars = 0;
  let start = 0;
  while (start < text.length) {
    const end = text.indexOf("\n", start);
    const lineEnd = end === -1 ? text.length : end;
    const length = lineEnd - start;
    if (length > MINIFIED_LINE_CHARS && spaceCount(text, start, lineEnd) < length * MINIFIED_MAX_SPACE_SHARE) {
      longChars += length;
    }
    if (end === -1) break;
    start = end + 1;
  }
  return longChars > 0 && longChars >= text.length * MINIFIED_LONG_LINE_SHARE;
}

/** Spaces and tabs in `text` from `start` up to `end`. */
function spaceCount(text: string, start: number, end: number): number {
  let count = 0;
  for (let i = start; i < end; i++) {
    const code = text.charCodeAt(i);
    if (code === 32 || code === 9) count++;
  }
  return count;
}

/** True when `filePath` is minified by content alone: the name does not say, long lines fill `head`. */
export function isMinifiedByContent(filePath: string, head: Buffer | string): boolean {
  return !isMinifiedName(filePath) && checksMinifiedContent(filePath) && hasMinifiedLine(head);
}

/** True when `filePath` is minified: by name, or, for JS/CSS, by long lines filling `head`. */
export function isMinifiedFile(filePath: string, head?: Buffer | string): boolean {
  return isMinifiedName(filePath) || (head !== undefined && isMinifiedByContent(filePath, head));
}
