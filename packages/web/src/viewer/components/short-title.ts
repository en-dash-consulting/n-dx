/**
 * The ten-word bound on a short title the dashboard shows outside an item's
 * open detail panel. Applied to a stored short title only: an item without
 * one shows its title whole (`impact-tags.ts` `displayTitle`).
 *
 * The viewer cannot import rex, so this is the twin of rex's
 * `deriveShortTitle` (`packages/rex/src/core/short-title.ts`);
 * `tests/unit/viewer/short-title-display.test.ts` holds the two to the same
 * output.
 *
 * @module viewer/components/short-title
 */

/** The most words a short title holds. */
export const MAX_SHORT_TITLE_WORDS = 10;

/**
 * `text` cut to {@link MAX_SHORT_TITLE_WORDS} words, with an ellipsis when
 * anything was cut. Whitespace runs collapse; a trailing comma, colon,
 * semicolon or dash before the cut is dropped.
 */
export function deriveShortTitle(text: string): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length <= MAX_SHORT_TITLE_WORDS) return words.join(" ");
  const kept = words.slice(0, MAX_SHORT_TITLE_WORDS).join(" ").replace(/[\s,;:\-–—]+$/u, "");
  return `${kept}…`;
}
