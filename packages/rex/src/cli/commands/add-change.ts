/**
 * `rex add` on a v2 PRD (product/ and changes/): every add creates a node on
 * the change layer, never a level-based item. A v1 tree never reaches here.
 *
 * - **Manual** (`--title`): a change (default), or a task or subtask under
 *   `--parent`, through `core/change-add.ts`. `--criterion` is the item's
 *   acceptance criteria, as on v1.
 * - **Descriptions** (positional, `--description`, `--file`, stdin): each one
 *   becomes a change. No LLM decomposition: a change is one intent, and its
 *   tasks are written when it is picked up. `--summary` sets the change's
 *   plain-language summary; the JSON preview with `--summarize` drafts one per
 *   change with the light-tier model (the dashboard's capture bar shows it, and
 *   its accept passes it back as `--summary`). A draft that fails is left out.
 *   The same call drafts a short title when the title runs past ten words
 *   (`rex.generateShortTitles`); the preview row carries it and the accept
 *   passes it back as `--generated-short-title`.
 *
 * A node created without a short title whose title runs past ten words is
 * named by the light-tier model after the write
 * (`analyze/short-title-generate.ts`); `--no-short-title` skips that.
 *
 * A new change lands in the Inbox with `needsPlacement`; the output names it
 * and the placement rules' shortlist, and `rex change place` records one.
 */

import { readFile } from "node:fs/promises";
import type { AddChangeNodeInput } from "../../core/change-add.js";
import { ChangePlacementError, suggestPlacement, type PlacementSuggestion } from "../../core/change-place.js";
import type { Priority } from "../../schema/index.js";
import type { ChangeNodeType } from "../../schema/v2.js";
import { indexTree, type RuleNode, type V2Tree } from "../../schema/v2-rules.js";
import { resolveRexPaths, resolveStore } from "../../store/index.js";
import { loadPrdModel } from "../../store/prd-model-reader.js";
import { withPrdModelTransaction } from "../../store/prd-model-transaction.js";
import { CLIError } from "../errors.js";
import { info, result } from "../output.js";
import { parseCsvList } from "../parse-utils.js";
import { addProposedChanges, markGenerated, type ProposedChangeInput } from "../../recommend/changes-from-proposals.js";
import { CAPABILITY_CRITERION_FLAG, REMOVE_CAPABILITY_CRITERION_FLAG, formatPlacementSuggestion, nodeLabel } from "./v2-cli.js";
import { initializeSmartAddLLM, resolveLightSmartAddModel } from "./smart-add.js";
import { cleanShortTitleAnswer, scheduleShortTitles, spawnClaude } from "../../analyze/index.js";
import { cleanGeneratedShortTitle, needsShortTitle } from "../../core/short-title.js";
import { loadGenerateShortTitles } from "../../core/short-title-policy.js";

export const CHANGE_NODE_TYPES: readonly ChangeNodeType[] = ["change", "task", "subtask"];

/** The positional or `--type` that `rex add` on a v2 tree takes. */
export function isChangeNodeType(value: string | undefined): value is ChangeNodeType {
  return CHANGE_NODE_TYPES.includes(value as ChangeNodeType);
}

/** A node `rex add` created, with the placement shortlist when it needs one. */
export interface Added {
  node: RuleNode;
  /** Rules' shortlist for a new change still in the Inbox. */
  suggestion?: PlacementSuggestion;
  /** Shortlisted targets by id. */
  targets?: Record<string, Pick<RuleNode, "id" | "displayId" | "title">>;
}

/** `rex add [change|task|subtask] --title="..."` on a v2 tree. */
export async function cmdAddChange(
  dir: string,
  typeArg: string | undefined,
  flags: Record<string, string>,
  multiFlags: Record<string, string[]> = {},
): Promise<void> {
  refuseCapabilityCriteria(multiFlags);
  if (flags.level !== undefined || (typeArg !== undefined && !isChangeNodeType(typeArg))) {
    throw new CLIError(
      `This PRD uses the v2 layout, where items have a type, not a level ("${flags.level ?? typeArg}").`,
      `Pass ${CHANGE_NODE_TYPES.join(", ")} (default change): rex add [change|task|subtask] --title="...".`,
    );
  }
  if (flags.status !== undefined) throw new CLIError("--status is not set on add in a v2 PRD: a new change, task or subtask starts pending.");
  const type = typeArg ?? (flags.type as ChangeNodeType | undefined) ?? "change";
  if (!isChangeNodeType(type)) throw new CLIError(`Invalid --type "${type}".`, `Use ${CHANGE_NODE_TYPES.join(", ")}.`);
  const title = flags.title?.trim();
  if (!title) throw new CLIError("Missing required flag: --title", 'Usage: rex add [change|task|subtask] --title="..."');

  const criteria = (multiFlags.criterion ?? []).map((c) => c.trim()).filter(Boolean);
  const input: AddChangeNodeInput = {
    type,
    title,
    ...(flags.parent ? { parentId: flags.parent } : {}),
    ...(flags["short-title"]?.trim() ? { shortTitle: flags["short-title"].trim() } : {}),
    ...(flags.summary?.trim() ? { summary: flags.summary.trim() } : {}),
    ...(flags.description ? { description: flags.description } : {}),
    ...(criteria.length ? { acceptanceCriteria: criteria } : {}),
    ...(flags.source ? { source: flags.source } : {}),
    ...(flags.priority ? { priority: flags.priority as Priority } : {}),
    ...(flags.prioritized === "true" ? { prioritized: true } : {}),
    ...(flags.blockedBy ? { blockedBy: parseCsvList(flags.blockedBy) } : {}),
  };
  const [added] = await addChanges(dir, [input], flags.area?.trim() || undefined, { shortTitles: flags["no-short-title"] !== "true" });
  report([added], flags.format === "json");
}

/** `rex add "<description>" …` on a v2 tree: one change per description or file. */
export async function cmdAddChangesFromDescriptions(
  dir: string,
  descriptions: string[],
  flags: Record<string, string>,
  multiFlags: Record<string, string[]> = {},
): Promise<void> {
  refuseCapabilityCriteria(multiFlags);
  const files = multiFlags.file ?? (flags.file ? [flags.file] : []);
  const texts = [...descriptions, ...(await Promise.all(files.map((f) => readFile(f, "utf-8"))))]
    .map((t) => t.trim())
    .filter(Boolean);
  if (!texts.length) throw new CLIError("Missing description or --file flag.", 'Usage: rex add "<description>" or rex add --file=<path>');
  // Ranks each new change's placement among one area's capabilities and constraints.
  const area = flags.area?.trim() || undefined;
  const preview = flags.format === "json" && flags.accept !== "true";
  // Text the user typed is kept whole: no cap, only a surrounding pair of quotes comes off.
  const given = cleanSummary(flags.summary, Number.POSITIVE_INFINITY);
  if (given && texts.length > 1) {
    throw new CLIError(
      "--summary names one change's summary, but this adds " + texts.length + " changes.",
      "Add one description with --summary, or leave it out and draft one per change with --summarize.",
    );
  }
  // A short title the preview drafted, passed back by its accept: generated, so a name clash drops it.
  const passedBack = flags["generated-short-title"]?.trim();
  if (passedBack && texts.length > 1) {
    throw new CLIError(
      "--generated-short-title names one change's short title, but this adds " + texts.length + " changes.",
      "Add one description with it, or leave it out.",
    );
  }
  const drafted: ChangeDraft[] = preview && flags.summarize === "true" && !given
    ? await draftChanges(dir, texts, flags.model)
    : texts.map(() => ({}));
  const inputs = texts.map((text, i): AddChangeNodeInput => {
    const title = titleFrom(text);
    const summary = given ?? drafted[i].summary;
    const shortTitle = cleanGeneratedShortTitle(passedBack, title) ?? drafted[i].shortTitle;
    return markGenerated({
      type: "change",
      title,
      ...(shortTitle ? { shortTitle } : {}),
      ...(summary ? { summary } : {}),
      ...(text !== title ? { description: text } : {}),
      ...(flags.parent ? { parentId: flags.parent } : {}),
      ...(flags.priority ? { priority: flags.priority as Priority } : {}),
    });
  });
  // `--format=json` without `--accept` is smart-add's preview contract (the
  // dashboard's Quick Add relies on it): report what would be created, write nothing.
  if (preview) {
    const { tree } = await loadPrdModel(resolveRexPaths(dir).rexDir);
    const rows = jsonRows(planChanges(tree, inputs, new Date(), area).added);
    // `proposals` and `qualityIssues` keep smart-add's preview keys, so a v1-shaped reader sees an empty preview, not a parse error.
    return result(JSON.stringify({ preview: true, changes: rows, proposals: [], qualityIssues: [] }, null, 2));
  }
  report(await addChanges(dir, inputs, area, { shortTitles: flags["no-short-title"] !== "true" }), flags.format === "json");
}

/** Longest summary kept: one or two sentences, not a description. */
export const SUMMARY_MAX_CHARS = 400;

/** Quote pairs a model (or a shell) wraps a whole summary in. */
const QUOTE_PAIRS: ReadonlyArray<readonly [string, string]> = [['"', '"'], ["'", "'"], ["“", "”"], ["‘", "’"]];

/**
 * A summary as stored: one line, trimmed, without quotes wrapped around the
 * whole of it, at most `maxChars`; undefined when empty. Only a matching pair
 * comes off, so `labelled "Undo"` and `the admins'` keep their quote.
 */
export function cleanSummary(raw: string | undefined, maxChars = SUMMARY_MAX_CHARS): string | undefined {
  let text = (raw ?? "").replace(/\s+/g, " ").trim();
  for (let wrapped = true; wrapped;) {
    wrapped = false;
    for (const [open, close] of QUOTE_PAIRS) {
      if (text.length >= 2 && text.startsWith(open) && text.endsWith(close)) {
        text = text.slice(open.length, -close.length).trim();
        wrapped = true;
      }
    }
  }
  if (!text) return undefined;
  return text.length > maxChars ? `${text.slice(0, maxChars - 1).trimEnd()}…` : text;
}

/**
 * The prompt that drafts a change's plain-language summary from the text that
 * describes it; with `withShortTitle`, the same call also names the change in
 * ten words or fewer on a last `Short title:` line.
 */
export function summaryPrompt(text: string, withShortTitle = false): string {
  return [
    "Write one or two plain sentences for a product owner or team lead who does not write code,",
    "saying what this change does and why it is worth doing.",
    withShortTitle
      ? "No file paths, code identifiers or jargon. Reply with the sentences, then one last line `Short title: <the change named in ten words or fewer>`."
      : "No file paths, code identifiers or jargon. Reply with the sentences only.",
    "",
    "Change:",
    text,
  ].join("\n");
}

/** What one drafting call wrote for a change. */
export interface ChangeDraft {
  summary?: string;
  /** Present only when one was asked for and the answer carried a usable one. */
  shortTitle?: string;
}

const SHORT_TITLE_LINE = /^\s*short title:\s*(.*)$/i;

/** A drafting answer split into its summary and, when a `Short title:` line was asked for, its short title for `title`. */
export function parseChangeDraft(answer: string, title: string, withShortTitle: boolean): ChangeDraft {
  if (!withShortTitle) return definedOnly({ summary: cleanSummary(answer) });
  const lines = answer.split(/\r?\n/);
  const at = lines.findIndex((line) => SHORT_TITLE_LINE.test(line));
  if (at < 0) return definedOnly({ summary: cleanSummary(answer) });
  const named = SHORT_TITLE_LINE.exec(lines[at])![1];
  return definedOnly({
    summary: cleanSummary(lines.filter((_, i) => i !== at).join("\n")),
    shortTitle: cleanShortTitleAnswer(named, title),
  });
}

function definedOnly(draft: ChangeDraft): ChangeDraft {
  return { ...(draft.summary ? { summary: draft.summary } : {}), ...(draft.shortTitle ? { shortTitle: draft.shortTitle } : {}) };
}

/**
 * Draft a summary per text with `complete` (one call each, in order), and in
 * the same call a short title for each text `wantsShortTitle` names. A call
 * that fails or answers nothing leaves that text without either.
 */
export async function draftChangesWith(
  texts: readonly string[],
  complete: (prompt: string) => Promise<string>,
  wantsShortTitle: (text: string) => boolean = () => false,
): Promise<ChangeDraft[]> {
  const out: ChangeDraft[] = [];
  for (const text of texts) {
    const withShortTitle = wantsShortTitle(text);
    try {
      out.push(parseChangeDraft(await complete(summaryPrompt(text, withShortTitle)), titleFrom(text), withShortTitle));
    } catch (err) {
      process.stderr.write(`rex: could not draft a summary: ${err instanceof Error ? err.message : String(err)}\n`);
      out.push({});
    }
  }
  return out;
}

/**
 * Draft a summary per text with `complete` (one call each, in order). A call
 * that fails or answers nothing leaves that text without one.
 */
export async function draftSummariesWith(
  texts: readonly string[],
  complete: (prompt: string) => Promise<string>,
): Promise<Array<string | undefined>> {
  return (await draftChangesWith(texts, complete)).map((draft) => draft.summary);
}

/**
 * {@link draftChangesWith} on the project's light-tier model (an explicit
 * `--model` wins). The call that drafts a summary also drafts the short title
 * of a change whose title runs past ten words, unless `rex.generateShortTitles` is off.
 */
async function draftChanges(dir: string, texts: readonly string[], model?: string): Promise<ChangeDraft[]> {
  await initializeSmartAddLLM(dir, "json", model);
  const chosen = model ?? (await resolveLightSmartAddModel(dir));
  const generate = await loadGenerateShortTitles(resolveRexPaths(dir).rexDir);
  return draftChangesWith(
    texts,
    async (prompt) => (await spawnClaude(prompt, chosen, undefined, "light")).text,
    (text) => generate && needsShortTitle(titleFrom(text)),
  );
}

/**
 * `inputs` added to `tree` in memory, with the placement shortlist for each
 * new change still in the Inbox; with `area`, ranked among that area's targets only.
 */
function planChanges(start: V2Tree, inputs: ProposedChangeInput[], now: Date, area?: string): { tree: V2Tree; added: Added[] } {
  const { tree, nodes } = addProposedChanges(start, inputs, { now });
  const ids = nodes.map((node) => node.id);
  const index = indexTree(tree);
  const added = ids.map((id): Added => {
    const node = index.resolve(id)!;
    if (node.type !== "change" || !node.needsPlacement) return { node };
    const suggestion = suggestInArea(tree, id, area);
    const targets = suggestion.shortlist.map((c) => index.resolve(c.target)!);
    return { node, suggestion, targets: Object.fromEntries(targets.map((t) => [t.id, { id: t.id, displayId: t.displayId, title: t.title }])) };
  });
  return { tree, added };
}

/** The rules' shortlist for `id`; an `--area` naming no live area is a usage error. */
function suggestInArea(tree: V2Tree, id: string, area: string | undefined): PlacementSuggestion {
  try {
    return suggestPlacement(tree, id, undefined, area === undefined ? {} : { area });
  } catch (err) {
    if (err instanceof ChangePlacementError && err.kind === "not-an-area") {
      throw new CLIError(`--area: ${err.plain}.`, "Pass an area's id, display id or slug (see 'rex product').");
    }
    throw err;
  }
}

/**
 * Add every input in one transaction, logging each, and rank placement for each
 * new change.
 *
 * Also the v2 accept path for `rex analyze` and `rex recommend`: a proposal
 * crossing into a v2 tree is an ordinary `rex add`, so it goes through one
 * door rather than a second creation pipeline that could place changes
 * differently. See `recommend/changes-from-proposals.ts`.
 */
export async function addChanges(
  dir: string,
  inputs: ProposedChangeInput[],
  area?: string,
  options: { /** False skips the generated short titles (`--no-short-title`). */ shortTitles?: boolean } = {},
): Promise<Added[]> {
  const rexDir = resolveRexPaths(dir).rexDir;
  let now!: Date;
  const { result: added } = await withPrdModelTransaction(rexDir, (model) => {
    now = new Date();
    const planned = planChanges(model.tree, inputs, now, area);
    return { tree: planned.tree, result: planned.added };
  });
  const store = await resolveStore(rexDir);
  for (const { node } of added) {
    await store.appendLog({ timestamp: now.toISOString(), event: "item_added", itemId: node.id, detail: `Added ${node.type}: ${node.title}` });
  }
  // Each node this created without a short title whose title runs past ten
  // words is named by the light-tier model in one call, after the write. Not
  // awaited: the command reports first and the CLI waits for it before exiting.
  if (options.shortTitles !== false) {
    const unnamed = added.map(({ node }) => node).filter((node) => !(node as { shortTitle?: string }).shortTitle);
    void scheduleShortTitles({ store, projectDir: dir, rexDir, items: unnamed.map((node) => ({ id: node.id, title: node.title })) });
  }
  return added;
}

function jsonRows(added: Added[]) {
  return added.map(({ node, suggestion, targets }) => ({
    id: node.id,
    type: node.type,
    title: node.title,
    ...((node as { shortTitle?: string }).shortTitle ? { shortTitle: (node as { shortTitle?: string }).shortTitle } : {}),
    ...((node as { summary?: string }).summary ? { summary: (node as { summary?: string }).summary } : {}),
    // The text the title was cut from, so a preview can show it is kept.
    ...descriptionOf(node),
    ...(node.needsPlacement ? { needsPlacement: true } : {}),
    ...(suggestion
      ? {
          placement: {
            relation: suggestion.relation,
            // Each candidate carries its target's label, as the text report
            // already resolves it. A JSON consumer — the dashboard's Quick Add
            // — has no tree to resolve `target` against, and a bare id names
            // nothing to the reader.
            shortlist: suggestion.shortlist.map((c) => ({ ...c, ...labelOf(targets?.[c.target]) })),
          },
        }
      : {}),
  }));
}

/** A node's description: a change keeps it as `intent`, a task or subtask as `description`. */
function descriptionOf(node: RuleNode): { description?: string } {
  const text = node.type === "change" ? (node as { intent?: string }).intent : (node as { description?: string }).description;
  return text ? { description: text } : {};
}

function labelOf(target: Pick<RuleNode, "id" | "displayId" | "title"> | undefined) {
  if (!target) return {};
  return { title: target.title, ...(target.displayId ? { displayId: target.displayId } : {}) };
}

/** What was created, with each new change's placement shortlist. */
export function report(added: Added[], json: boolean): void {
  if (json) {
    const rows = jsonRows(added);
    return result(JSON.stringify(rows.length === 1 ? rows[0] : rows, null, 2));
  }
  for (const { node, suggestion, targets } of added) {
    result(`Created ${node.type}: ${node.title}`);
    result(`  ID: ${nodeLabel(node)}`);
    if (suggestion) {
      for (const line of formatPlacementSuggestion(suggestion, nodeLabel(node), (id) => targets?.[id])) result(line);
    }
  }
  if (added.some((a) => a.suggestion)) info("  See 'rex product show' for the capabilities and constraints a change can be placed on.");
}

function refuseCapabilityCriteria(multiFlags: Record<string, string[]>): void {
  if (multiFlags[CAPABILITY_CRITERION_FLAG]?.length || multiFlags[REMOVE_CAPABILITY_CRITERION_FLAG]?.length) {
    throw new CLIError(
      `--${CAPABILITY_CRITERION_FLAG} edits a capability's capability criteria, which rex add does not.`,
      "Use --criterion for this item's acceptance criteria; amend a capability with rex change place --relation=amends or rex product edit.",
    );
  }
}

const MAX_TITLE = 80;

/** A change title from a description: its first line, without Markdown heading or list marks, cut at a word near 80 characters. */
export function titleFrom(text: string): string {
  const first = text.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? "";
  const line = first.replace(/^(#+|[-*]|\d+[.)])\s+/, "").trim();
  if (line.length <= MAX_TITLE) return line;
  const cut = line.slice(0, MAX_TITLE);
  const space = cut.lastIndexOf(" ");
  return `${(space > MAX_TITLE / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
