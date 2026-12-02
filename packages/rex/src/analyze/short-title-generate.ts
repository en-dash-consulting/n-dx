/**
 * Short titles written by the model for items created or retitled without one.
 *
 * `rex analyze` gets a short title from the call that proposes the work. Every
 * other create path, and a title edit, has no model call to ride on, so it
 * comes here: one light-tier call, made only when a title runs past ten
 * words and `rex.generateShortTitles` is on. Items created together (an
 * accepted batch) share one call.
 *
 * The call is made **after** the item is written. A create never waits on the
 * model and never fails because of it: no vendor configured, a failed or slow
 * call, an unusable answer or a name an open item already shows all leave the
 * item without a short title, and it shows its title. The short title is then
 * stored under the PRD lock, only if the item still has that title and no
 * short title — an edit made meanwhile wins.
 *
 * The `rex` command line awaits the work before it exits
 * (`core/background-work.ts`); a server (MCP, the dashboard) lets it finish in
 * the background.
 *
 * @module rex/analyze/short-title-generate
 */

import { DEFAULT_LLM_VENDOR, createLLMClient, resolveVendorModel } from "@n-dx/llm-client";
import { trackBackgroundWork, whenBackgroundWorkSettles } from "../core/background-work.js";
import { cleanGeneratedShortTitle, findNameCollision, holdsName, needsShortTitle, shortTitleOf } from "../core/short-title.js";
import { loadGenerateShortTitles } from "../core/short-title-policy.js";
import { findItem } from "../core/tree.js";
import type { PRDItem } from "../schema/index.js";
import type { PRDStore } from "../store/index.js";
import { loadClaudeConfig, loadLLMConfig } from "../store/project-config.js";

/** Sends one prompt to a model and returns its text. */
export type ShortTitleCompleter = (prompt: string) => Promise<string>;

/** Builds the completer for a project, or undefined when it has no model to ask. */
export type ShortTitleCompleterFactory = (projectDir: string, rexDir: string) => Promise<ShortTitleCompleter | undefined>;

/** Longest one call may take; past it the item keeps its title. */
export const SHORT_TITLE_TIMEOUT_MS = 30_000;

/** The prompt that names `title` in ten words or fewer. */
export function shortTitlePrompt(title: string): string {
  return [
    "Name this work item in ten words or fewer, for a row in a list.",
    "Keep what makes it distinct from its neighbours; drop detail the full title carries.",
    "Reply with the short title only: one line, no quotes, no trailing period.",
    "",
    "Title:",
    title,
  ].join("\n");
}

/** Quote pairs a model wraps a whole answer in. */
const QUOTE_PAIRS: ReadonlyArray<readonly [string, string]> = [['"', '"'], ["'", "'"], ["“", "”"], ["‘", "’"], ["`", "`"]];

/** A model's answer as a storable short title for `title`, or undefined when it gave nothing usable. */
export function cleanShortTitleAnswer(answer: string, title: string): string | undefined {
  let text = (answer.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? "").replace(/^short title:\s*/i, "");
  for (const [open, close] of QUOTE_PAIRS) {
    if (text.length >= 2 && text.startsWith(open) && text.endsWith(close)) text = text.slice(open.length, -close.length).trim();
  }
  text = text.replace(/\.$/, "");
  // A model that ran long is not cut mid-phrase into a name: the title is the better row.
  if (!text || needsShortTitle(text)) return undefined;
  return cleanGeneratedShortTitle(text, title);
}

/** Most titles named in one call; a larger batch is split. */
export const SHORT_TITLE_BATCH = 25;

/** The prompt that names several titles at once, answered one numbered line each. */
export function shortTitlesPrompt(titles: readonly string[]): string {
  return [
    "Name each work item below in ten words or fewer, for a row in a list.",
    "Keep what makes it distinct from its neighbours; drop detail the full title carries.",
    "Reply with one line per item and nothing else, as `<number>. <short title>`: no quotes, no trailing period.",
    "",
    "Titles:",
    ...titles.map((title, i) => `${i + 1}. ${title.replace(/\s+/g, " ").trim()}`),
  ].join("\n");
}

/** A numbered answer read back against the titles it names; a line that is missing or unusable leaves its title unnamed. */
export function parseShortTitlesAnswer(answer: string, titles: readonly string[]): Array<string | undefined> {
  const out: Array<string | undefined> = titles.map(() => undefined);
  for (const line of answer.split(/\r?\n/)) {
    const match = /^\s*(\d+)[.):]\s+(.+)$/.exec(line);
    if (!match) continue;
    const index = Number(match[1]) - 1;
    if (index >= 0 && index < titles.length && out[index] === undefined) out[index] = cleanShortTitleAnswer(match[2], titles[index]);
  }
  return out;
}

/**
 * A short title per title from `complete`, in order. A title of ten words or
 * fewer gets none and is never sent; when none is longer no call is made. One
 * title is one call, several share calls of up to {@link SHORT_TITLE_BATCH}.
 * A call that fails or answers nothing usable leaves its titles unnamed.
 * Never throws.
 */
export async function generateShortTitlesWith(titles: readonly string[], complete: ShortTitleCompleter): Promise<Array<string | undefined>> {
  const out: Array<string | undefined> = titles.map(() => undefined);
  const long = titles.map((title, index) => ({ title, index })).filter((t) => needsShortTitle(t.title));
  for (let start = 0; start < long.length; start += SHORT_TITLE_BATCH) {
    const chunk = long.slice(start, start + SHORT_TITLE_BATCH);
    const chunkTitles = chunk.map((t) => t.title);
    try {
      const named = chunk.length === 1
        ? [cleanShortTitleAnswer(await complete(shortTitlePrompt(chunkTitles[0])), chunkTitles[0])]
        : parseShortTitlesAnswer(await complete(shortTitlesPrompt(chunkTitles)), chunkTitles);
      chunk.forEach((t, i) => { out[t.index] = named[i]; });
    } catch {
      // This chunk's items keep their titles.
    }
  }
  return out;
}

/** {@link generateShortTitlesWith} for one title. */
export async function generateShortTitleWith(title: string, complete: ShortTitleCompleter): Promise<string | undefined> {
  return (await generateShortTitlesWith([title], complete))[0];
}

/**
 * Set by the shared vitest setup (`tests/setup-session-env.js`) and inherited
 * by every CLI a test spawns: the real completer is never built, so a suite
 * that adds an item with a long title cannot start a vendor CLI or bill a
 * key. Tests of generation inject a factory, which this does not gate.
 */
export const NO_SHORT_TITLE_CALLS_ENV = "NDX_TEST_NO_SHORT_TITLE_CALLS";

/** The project's light-tier model, through `@n-dx/llm-client`. */
const projectCompleter: ShortTitleCompleterFactory = async (projectDir, rexDir) => {
  if (process.env[NO_SHORT_TITLE_CALLS_ENV]) return undefined;
  const llmConfig = { ...(await loadLLMConfig(rexDir)) };
  const claude = await loadClaudeConfig(rexDir);
  if (claude && Object.keys(claude).length) llmConfig.claude = { ...claude, ...(llmConfig.claude ?? {}) };
  const vendor = llmConfig.vendor ?? DEFAULT_LLM_VENDOR;
  const client = createLLMClient({ vendor, llmConfig, cwd: projectDir });
  const model = resolveVendorModel(vendor, llmConfig, "light");
  return async (prompt) => (await client.complete({ prompt, model, timeoutMs: SHORT_TITLE_TIMEOUT_MS })).text;
};

let completerFactory: ShortTitleCompleterFactory = projectCompleter;

/** Replace how a project's completer is built (tests); undefined restores the real one. */
export function setShortTitleCompleterFactory(factory: ShortTitleCompleterFactory | undefined): void {
  completerFactory = factory ?? projectCompleter;
}

/** Rejects after `ms`, so a hung vendor process cannot hold a command open. */
function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("short title timed out")), ms);
    timer.unref?.();
    work.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err) => { clearTimeout(timer); reject(err); },
    );
  });
}

/**
 * Generated short titles for `titles` in this project, in order; undefined
 * where there is none: the title is short enough, generation is off, no model
 * answers, or the answer is unusable. Never throws.
 */
export async function generateShortTitles(projectDir: string, rexDir: string, titles: readonly string[]): Promise<Array<string | undefined>> {
  const none = titles.map(() => undefined);
  if (!titles.some(needsShortTitle)) return none;
  try {
    if (!(await loadGenerateShortTitles(rexDir))) return none;
    const complete = await completerFactory(projectDir, rexDir);
    if (!complete) return none;
    return await generateShortTitlesWith(titles, (prompt) => withTimeout(complete(prompt), SHORT_TITLE_TIMEOUT_MS));
  } catch {
    return none;
  }
}

/** {@link generateShortTitles} for one title. */
export async function generateShortTitle(projectDir: string, rexDir: string, title: string): Promise<string | undefined> {
  return (await generateShortTitles(projectDir, rexDir, [title]))[0];
}

/** Items just created or retitled without a short title. */
export interface ShortTitleBatch {
  store: PRDStore;
  projectDir: string;
  rexDir: string;
  /** Each item's id and the title its short title is written for; a later retitle cancels that write. */
  items: ReadonlyArray<{ id: string; title: string }>;
}

/** One item of a {@link ShortTitleBatch}. */
export interface ShortTitleJob extends Omit<ShortTitleBatch, "items"> {
  id: string;
  title: string;
}

/** Thrown inside the store's write to leave the item as it is. */
class Unchanged extends Error {}

async function run(batch: ShortTitleBatch): Promise<void> {
  const items = [...new Map(batch.items.filter((i) => needsShortTitle(i.title)).map((i) => [i.id, i])).values()];
  const named = await generateShortTitles(batch.projectDir, batch.rexDir, items.map((i) => i.title));
  for (const [i, item] of items.entries()) {
    const shortTitle = named[i];
    if (!shortTitle) continue;
    try {
      await batch.store.updateItem(item.id, { shortTitle }, {
        // The model named it; whoever last edited the item still did.
        preserveModifiedBy: true,
        assertBeforeWrite: (current) => {
          const self = findItem(current as PRDItem[], item.id)?.item;
          if (!self || self.title !== item.title || shortTitleOf(self)) throw new Unchanged();
          // A generated name never takes one an open item already shows.
          if (holdsName(self.status) && findNameCollision(current, shortTitle, item.id)) throw new Unchanged();
        },
      });
    } catch {
      // The item moved on, was removed, or the write was refused: it keeps its title.
    }
  }
}

/**
 * Write short titles for the items in the background, for each whose title
 * runs past ten words, when generation is on. Returns at once; the promise
 * settles when the work is done and never rejects.
 */
export function scheduleShortTitles(batch: ShortTitleBatch): Promise<void> {
  if (!batch.items.some((i) => needsShortTitle(i.title))) return Promise.resolve();
  return trackBackgroundWork(run(batch));
}

/** {@link scheduleShortTitles} for one item. */
export function scheduleShortTitle(job: ShortTitleJob): Promise<void> {
  const { id, title, ...rest } = job;
  return scheduleShortTitles({ ...rest, items: [{ id, title }] });
}

/** Settles once every scheduled short title has been written or given up on. */
export const whenShortTitlesSettle = whenBackgroundWorkSettles;
