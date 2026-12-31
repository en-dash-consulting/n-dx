import type { Look } from "./pages.js";

/* WHAT IS WRONG WITH A PAGE, from what was seen of it. It needs no browser, so the tests hold it. */

/** What the page itself can tell (probe.ts). */
export interface Facts {
  mains: number;
  headings: number;
  /** What can be scrolled sideways: "the page", "its main area". */
  sideways: string[];
  /** The main area shows nothing but its title block and the way there. */
  empty: boolean;
}
export interface Violation { id: string; help: string; where: string[] }
/** What went wrong while it was open. */
export interface Heard { errors: string[]; console: string[]; requests: string[] }
export interface Seen extends Facts {
  violations: Violation[];
  /** The visible controls Tab never came to, by name. */
  unreached: string[];
}

export const wrongIn = ({ errors, console: lines, requests }: Heard): string[] => [
  ...errors.map((e) => `threw: ${e}`),
  ...lines.map((e) => `an error on the console: ${e}`),
  ...requests.map((r) => `a request failed: ${r}`),
];

export const wrongWith = ({ mains, headings, sideways, empty, violations, unreached }: Seen): string[] => [
  ...(mains === 1 ? [] : [`${mains} visible main areas, not one`]),
  ...(headings === 1 ? [] : [`${headings} visible h1 headings, not one`]),
  ...sideways.map((what) => `${what} scrolls sideways`),
  ...(empty ? ["its main area is empty"] : []),
  ...violations.map(({ id, help, where }) => `axe ${id}: ${help} (${where.join(", ")})`),
  ...unreached.map((name) => `Tab never reaches ${name}`),
];

/** Every line names the page, the size and the look, so it can be found again. */
export const named = (page: string, { width, height, scheme }: Look) => `${page}, ${width}x${height}, ${scheme}`;

/** The last line, and what the command exits with. A run that opened nothing found nothing out. */
export function verdict(opened: number, problems: number): { said: string; code: 0 | 1 } {
  if (problems) return { said: `browser: ${problems} problem${problems === 1 ? "" : "s"}.`, code: 1 };
  if (!opened) return { said: "browser: nothing was opened, so nothing was checked.", code: 1 };
  return { said: `browser: ${opened} pages and walks, nothing wrong.`, code: 0 };
}
