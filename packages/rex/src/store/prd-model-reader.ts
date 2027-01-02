/**
 * Dual-read PRD loader: one model from either storage version.
 *
 * - **v2** — when `<rexDir>/product/` exists. Its root `index.md` frontmatter
 *   carries the title and the `schema` stamp. `product/` and `changes/` are
 *   read as node trees, each node's intent merged with its folder's
 *   `state.yaml` row.
 * - **v1** — otherwise. `<rexDir>/prd_tree/` is parsed by the v1 parser and
 *   each item's `level` mapped to a v2 `type` (see {@link V1_LEVEL_TYPES}).
 *
 * Either way the result is a {@link V2Tree}. Wired to nothing yet: the v2
 * store consumes it when it lands.
 *
 * ## v2 layout read here
 *
 * ```
 * product/index.md          root header (title, schema)
 * product/state.yaml        state for leaf nodes at the root
 * product/<slug>/index.md   a folder node: intent frontmatter + Markdown body
 * product/<slug>/state.yaml state for the folder node and its leaf files
 * product/<slug>/<leaf>.md  a leaf node
 * changes/…                 the same shape, with no root header
 * changes/inbox/            reserved: unplaced changes (see {@link INBOX_DIRNAME})
 * ```
 *
 * Children are read in slug order. A node whose intent fails validation is
 * skipped with its subtree and reported in `warnings`, as are state rows that
 * match no node. A malformed `state.yaml` throws: reading its nodes as
 * pending would misreport their status.
 *
 * A folder's entries, and the two layers, are read concurrently, at most
 * {@link PRD_READ_CONCURRENCY} reads at a time. Warnings and the caller's
 * collections still come back in the order a one-at-a-time read gives.
 *
 * ## Schema skew
 *
 * A stamp this build cannot read is refused with {@link SchemaSkewError},
 * naming the tree's version, the newest this build understands, and the fix.
 * `NDX_IGNORE_SCHEMA_SKEW=1` or `--ignore-schema-skew` (see
 * {@link ignoreSchemaSkewRequested}) reads it anyway for inspection: a warning
 * goes to stderr and the model is marked read-only, so
 * {@link assertPrdModelWritable} refuses every write.
 *
 * @module rex/store/prd-model-reader
 */

import { existsSync, type Dirent } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { ItemLevel, PRDItem } from "../schema/index.js";
import { SCHEMA_VERSION, isCompatibleSchema } from "../schema/index.js";
import { ItemStateSchema, NodeIntentSchema, RootHeaderSchema, SCHEMA_VERSION_V2, isV2Schema, type ItemState, type Layer, type NodeType, type StateFile } from "../schema/v2.js";
import type { RuleNode, V2Tree } from "../schema/v2-rules.js";
import { markSkipped, parseFolderTree, parseFrontmatter, type ParseWarning } from "./folder-tree-parser.js";
import { PRD_TREE_DIRNAME, TREE_META_FILENAME } from "./paths.js";
import { STATE_FILE_NAME, extraTopLevelKeys, loadStateFile } from "./state-writer.js";
import { parseTreeMeta } from "./tree-meta.js";

export const PRODUCT_DIRNAME = "product";
export const CHANGES_DIRNAME = "changes";

/**
 * The Inbox: a folder name reserved under `changes/`, not a change.
 *
 * An unplaced change lives at `changes/inbox/<slug>/index.md` with
 * `needsPlacement: true` in its own folder's `state.yaml`; placement clears the
 * flag and the next write moves the change out to the change-layer root
 * (`isInboxChange` in `prd-model-writer.ts`). The folder is storage only: the
 * model keeps its children where an unplaced change belongs, as top-level
 * changes, so counts, selection and the rules see no folder at all.
 *
 * A `changes/<slug>/` holding an unplaced change still reads — the flag is the
 * only thing that decides where the next write puts it.
 */
export const INBOX_DIRNAME = "inbox";

/** Environment variable that turns on read-only inspection of a skewed tree. */
export const IGNORE_SCHEMA_SKEW_ENV = "NDX_IGNORE_SCHEMA_SKEW";
/** Command-line flag equivalent of {@link IGNORE_SCHEMA_SKEW_ENV}. */
export const IGNORE_SCHEMA_SKEW_FLAG = "--ignore-schema-skew";

/**
 * Most reads this module has in flight at once (files and directory listings),
 * across every call in the process. The v1 tree parser reads outside it. macOS
 * allows 256 open files per process by default, and hench and the servers that
 * load the PRD hold files of their own.
 */
export const PRD_READ_CONCURRENCY = 32;

/** Newest schema this build reads. */
export const NEWEST_SCHEMA = SCHEMA_VERSION_V2;

/**
 * How a v1 level reads as a v2 type. A v1 tree has no product layer (placing
 * items there is the migration's job), so every item lands in `changes`:
 * epics and features read as changes, nested as they are stored. The original
 * `level` is kept on the node.
 */
export const V1_LEVEL_TYPES: Readonly<Record<ItemLevel, NodeType>> = {
  epic: "change",
  feature: "change",
  task: "task",
  subtask: "subtask",
};

export interface PrdModel {
  /** Which storage was read. */
  layout: "v1" | "v2";
  /** The stamp the tree was written at. */
  schema: string;
  title: string;
  /**
   * v2 only: the root `product/index.md` frontmatter as read (title, schema,
   * slugRule, requirements, stewards, unknown keys) and its Markdown `body`.
   * The writer takes `title` and `schema` from the fields above, not from here.
   */
  header?: Record<string, unknown>;
  tree: V2Tree;
  warnings: ParseWarning[];
  /** Set when the tree was read past a schema refusal; every write must be refused. */
  readOnly?: SchemaSkewError;
}

export interface LoadPrdModelOptions {
  /** Read a skewed tree for inspection. Defaults to {@link IGNORE_SCHEMA_SKEW_ENV} in `env`. */
  ignoreSchemaSkew?: boolean;
  env?: NodeJS.ProcessEnv;
  /** Where the skew warning goes. Defaults to stderr. */
  warn?: (message: string) => void;
  /**
   * v2 only: filled with each loaded node's `state.yaml` row, by id. A merged
   * node cannot tell a state field this build does not declare from an intent
   * field; its row can.
   */
  stateRows?: Map<string, ItemState>;
  /**
   * v2 only: filled with each `state.yaml`'s top-level keys other than
   * `schema` and `items`, by the folder the file sits in. Files without any
   * are not listed.
   */
  folderState?: FolderStateKeys;
  /**
   * v2 only: filled with the folder each folder node (every change, and any
   * other node with children) is stored in, by id. Leaf `.md` nodes have none.
   */
  folders?: Map<string, string>;
}

/**
 * Top-level `state.yaml` keys other than `schema` and `items`, by folder: a
 * layer root's by its layer, a folder node's by the node's id.
 */
export interface FolderStateKeys {
  layers: Partial<Record<Layer, Record<string, unknown>>>;
  nodes: Map<string, Record<string, unknown>>;
}

// ── Schema skew ──────────────────────────────────────────────────

const STAMP = /^rex\/v(\d+)(?:\.\d+)*$/;

/** The major version of a `rex/vN[.m]` stamp, or undefined when it is not one. */
export function schemaMajor(stamp: string | undefined): number | undefined {
  const match = stamp === undefined ? null : STAMP.exec(stamp);
  return match ? Number(match[1]) : undefined;
}

/** A tree whose schema stamp this build cannot read. */
export class SchemaSkewError extends Error {
  readonly found: string | undefined;
  readonly newest = NEWEST_SCHEMA;
  /** The file that carries the stamp. */
  readonly source: string;

  /** Which versions disagree, without the fix: "PRD schema is rex/v3 (<file>), this ndx understands up to rex/v2". */
  readonly summary: string;

  constructor(found: string | undefined, source: string) {
    const summary = `PRD schema is ${found ?? "missing"} (${source}), this ndx understands up to ${NEWEST_SCHEMA}`;
    super(
      `${summary}: ${skewFix(found)}. ` +
        `To inspect it read-only, set ${IGNORE_SCHEMA_SKEW_ENV}=1 or pass ${IGNORE_SCHEMA_SKEW_FLAG}.`,
    );
    this.name = "SchemaSkewError";
    this.found = found;
    this.source = source;
    this.summary = summary;
  }
}

function skewFix(found: string | undefined): string {
  if (found === undefined) return `stamp it with schema: "${NEWEST_SCHEMA}"`;
  const major = schemaMajor(found);
  return major !== undefined && major > (schemaMajor(NEWEST_SCHEMA) ?? 0)
    ? "upgrade ndx (or run ndx migrate on the other side)"
    : `rewrite it as ${NEWEST_SCHEMA} with ndx migrate`;
}

/** Whether the read-only override is on, from the command line or the environment. */
export function ignoreSchemaSkewRequested(argv: readonly string[] = [], env: NodeJS.ProcessEnv = process.env): boolean {
  return argv.includes(IGNORE_SCHEMA_SKEW_FLAG) || env[IGNORE_SCHEMA_SKEW_ENV] === "1";
}

/** Throw unless writes to `model` are allowed. Every write path calls this first. */
export function assertPrdModelWritable(model: PrdModel): void {
  if (model.readOnly) {
    throw new Error(
      `Writes are refused: ${model.readOnly.summary}, and it was read for inspection only (${IGNORE_SCHEMA_SKEW_ENV}). ` +
        `To write it, ${skewFix(model.readOnly.found)}.`,
    );
  }
}

/**
 * Throw {@link SchemaSkewError} unless the v2 tree on disk under `rexDir` is
 * stamped v2, by the same rule {@link loadPrdModel} reads it under. Reads the
 * root `product/index.md`, not a model, so a tree restamped by a newer ndx
 * after it was read is refused even when its `state.yaml` stamps still say v2.
 * Run it under the PRD lock, before writing anything. No `product/` (a first
 * write) passes.
 */
export async function assertV2TreeWritable(rexDir: string): Promise<void> {
  const productDir = join(rexDir, PRODUCT_DIRNAME);
  if (!(await isDirectory(productDir))) return;
  const header = await readV2Header(productDir);
  if (!isV2Schema(header.schema)) throw new SchemaSkewError(header.schema, header.source);
}

// ── Entry point ──────────────────────────────────────────────────

/** Which layout {@link loadPrdModel} reads under `rexDir`, without reading the tree. */
export async function prdLayout(rexDir: string): Promise<PrdModel["layout"]> {
  return (await isDirectory(join(rexDir, PRODUCT_DIRNAME))) ? "v2" : "v1";
}

/**
 * Whether `rexDir` holds a PRD in either layout: a v2 `product/`, a v1
 * `prd_tree/`, or a legacy `prd.md` / `prd.json`. Synchronous, for error
 * formatting, which has no async path.
 */
export function rexDirHoldsPrd(rexDir: string): boolean {
  return [PRODUCT_DIRNAME, PRD_TREE_DIRNAME, "prd.md", "prd.json"].some((entry) => existsSync(join(rexDir, entry)));
}

/** Load the PRD under `rexDir` as one model, from whichever layout it uses. */
export async function loadPrdModel(rexDir: string, options: LoadPrdModelOptions = {}): Promise<PrdModel> {
  const ignore = options.ignoreSchemaSkew ?? ignoreSchemaSkewRequested([], options.env ?? process.env);
  const productDir = join(rexDir, PRODUCT_DIRNAME);
  const v2 = (await prdLayout(rexDir)) === "v2";
  const header = v2 ? await readV2Header(productDir) : await readV1Header(rexDir);

  let readOnly: SchemaSkewError | undefined;
  if (!(v2 ? isV2Schema(header.schema) : isCompatibleSchema(header.schema))) {
    readOnly = new SchemaSkewError(header.schema, header.source);
    if (!ignore) throw readOnly;
    (options.warn ?? ((m) => process.stderr.write(m + "\n")))(
      `Warning: ${readOnly.summary}. Reading it for inspection only (${IGNORE_SCHEMA_SKEW_ENV} / ${IGNORE_SCHEMA_SKEW_FLAG}); every write is refused.`,
    );
  }

  const warnings: ParseWarning[] = [...header.warnings];
  const ctx: ReadContext = { warnings, ignoreStamp: readOnly !== undefined, stateRows: options.stateRows, folderState: options.folderState, folders: options.folders };
  const tree = v2 ? await readLayers(rexDir, productDir, ctx) : await readV1Tree(join(rexDir, PRD_TREE_DIRNAME), warnings);
  return {
    layout: v2 ? "v2" : "v1",
    schema: header.schema ?? (v2 ? NEWEST_SCHEMA : SCHEMA_VERSION),
    title: header.title,
    ...(header.fields ? { header: header.fields } : {}),
    tree,
    warnings,
    ...(readOnly ? { readOnly } : {}),
  };
}

interface Header {
  title: string;
  schema: string | undefined;
  source: string;
  warnings: ParseWarning[];
  /** v2: the root frontmatter and `body`. */
  fields?: Record<string, unknown>;
}

async function readV2Header(productDir: string): Promise<Header> {
  const source = join(productDir, "index.md");
  const warnings: ParseWarning[] = [];
  const text = await readIfExists(source);
  const fm = text === null ? null : parseFrontmatter(text, source, warnings);
  if (text === null) warnings.push({ path: source, message: "Missing root index.md", skipped: true });
  else if (!fm) markSkipped(warnings, 0);
  const schema = typeof fm?.schema === "string" ? fm.schema : undefined;
  const parsed = RootHeaderSchema.safeParse(fm ?? {});
  if (!parsed.success && isV2Schema(schema)) {
    warnings.push({ path: source, message: `Invalid root header: ${issues(parsed.error.issues)}`, skipped: true });
  }
  const body = text === null ? undefined : bodyOf(text);
  const fields = { ...fm, ...(body ? { body } : {}) };
  return { title: typeof fm?.title === "string" ? fm.title : "PRD", schema, source, warnings, fields };
}

async function readV1Header(rexDir: string): Promise<Header> {
  const source = join(rexDir, TREE_META_FILENAME);
  const text = await readIfExists(source);
  const meta = text === null ? {} : parseTreeMeta(text);
  // A tree older than the marker reads as v1, as the v1 store does.
  return { title: meta.title ?? "PRD", schema: meta.schema ?? SCHEMA_VERSION, source, warnings: [] };
}

// ── v1 ───────────────────────────────────────────────────────────

async function readV1Tree(treeRoot: string, warnings: ParseWarning[]): Promise<V2Tree> {
  const parsed = await parseFolderTree(treeRoot);
  warnings.push(...parsed.warnings);
  const toNode = (item: PRDItem): RuleNode => {
    const { children, ...fields } = item;
    const file = parsed.itemFiles.get(item.id);
    // Legacy `## Subtask:` sections have no file of their own, so no name to freeze.
    const slug = file ? (basename(file) === "index.md" ? basename(dirname(file)) : basename(file, ".md")) : item.id;
    const node = { ...fields, type: V1_LEVEL_TYPES[item.level], slug } as RuleNode;
    if (children?.length) node.children = children.map(toNode);
    return node;
  };
  return { product: [], changes: parsed.items.map(toNode) };
}

// ── v2 ───────────────────────────────────────────────────────────

/**
 * What every v2 read step shares. Reads run concurrently, so each concurrent
 * step writes into a {@link fork} of its parent's collections, and the parent
 * {@link merge}s the forks back in the order the steps would have run one at a
 * time: what a caller sees never depends on which read finished first.
 */
interface ReadContext {
  warnings: ParseWarning[];
  ignoreStamp: boolean;
  stateRows?: Map<string, ItemState>;
  folderState?: FolderStateKeys;
  folders?: Map<string, string>;
}

/** `ctx` with empty collections of its own, for one step run concurrently with its siblings. */
function fork(ctx: ReadContext): ReadContext {
  return {
    warnings: [],
    ignoreStamp: ctx.ignoreStamp,
    ...(ctx.stateRows ? { stateRows: new Map() } : {}),
    ...(ctx.folderState ? { folderState: { layers: {}, nodes: new Map() } } : {}),
    ...(ctx.folders ? { folders: new Map() } : {}),
  };
}

/**
 * Replay `child`'s writes into `parent`. A map keeps a key's first position and
 * its last value, so replaying each fork's map in step order gives the map the
 * one-at-a-time writes gave.
 */
function merge(parent: ReadContext, child: ReadContext): void {
  for (const warning of child.warnings) parent.warnings.push(warning);
  child.stateRows?.forEach((row, id) => parent.stateRows?.set(id, row));
  child.folders?.forEach((dir, id) => parent.folders?.set(id, dir));
  if (child.folderState && parent.folderState) {
    Object.assign(parent.folderState.layers, child.folderState.layers);
    child.folderState.nodes.forEach((keys, id) => parent.folderState?.nodes.set(id, keys));
  }
}

/**
 * Each step's result in order, once every step has settled. A failure rejects
 * with the first failing step's error by position, so which error a broken tree
 * reports does not depend on timing.
 */
async function settleInOrder<T>(steps: Array<Promise<T>>): Promise<T[]> {
  const settled = await Promise.allSettled(steps);
  return settled.map((result) => {
    if (result.status === "rejected") throw result.reason;
    return result.value;
  });
}

/** Run `op` once fewer than `max` ops are running; queued ops start in call order. */
function concurrencyLimit(max: number): <T>(op: () => Promise<T>) => Promise<T> {
  let running = 0;
  const queue: Array<() => void> = [];
  return async (op) => {
    // A finishing op hands its slot straight to the next queued one, so `running` stays put.
    if (running < max) running++;
    else await new Promise<void>((start) => queue.push(start));
    try {
      return await op();
    } finally {
      const next = queue.shift();
      if (next) next();
      else running--;
    }
  };
}

/**
 * Every read here goes through this, so the process never holds more than
 * {@link PRD_READ_CONCURRENCY} at once. Wrap one file operation, never a step
 * that calls it again: waiting for a second slot while holding one can deadlock.
 * {@link isDirectory} and {@link readIfExists} take their own slot.
 */
const treeRead = concurrencyLimit(PRD_READ_CONCURRENCY);

/** Both layers, read concurrently. */
async function readLayers(rexDir: string, productDir: string, ctx: ReadContext): Promise<V2Tree> {
  const forks = [fork(ctx), fork(ctx)];
  const [product, changes] = await settleInOrder([
    readLayer(productDir, "product", forks[0]),
    readLayer(join(rexDir, CHANGES_DIRNAME), "changes", forks[1]),
  ]);
  for (const child of forks) merge(ctx, child);
  return { product, changes };
}

async function readLayer(layerDir: string, layer: Layer, ctx: ReadContext): Promise<RuleNode[]> {
  if (!(await isDirectory(layerDir))) return [];
  const folder = await readFolder(layerDir, ctx, layer === "changes" ? INBOX_DIRNAME : undefined);
  warnOrphanRows(layerDir, folder, ctx.warnings);
  const extra = extraTopLevelKeys(folder.state);
  if (extra && ctx.folderState) ctx.folderState.layers[layer] = extra;
  return childrenOf(folder);
}

/** A folder's `state.yaml`, its child nodes under the names they are stored by, and the state rows those children claimed. */
interface FolderRead {
  state: StateFile;
  named: Array<{ name: string; node: RuleNode }>;
  claimed: Set<string>;
}

function childrenOf(folder: FolderRead): RuleNode[] {
  return folder.named.map(({ node }) => node);
}

/**
 * The nodes stored directly in `dir`: subfolders with an `index.md`, and leaf
 * `.md` files, in slug order. A subfolder named `reserved` is not a node: it is
 * read as a folder of its own and its children join this folder's, sorted in
 * among them. That is how `changes/inbox/` holds top-level changes.
 */
async function readFolder(dir: string, ctx: ReadContext, reserved?: string): Promise<FolderRead> {
  const stateRead = treeRead(() => loadStateFile(dir, { ignoreSchemaStamp: ctx.ignoreStamp }));
  const listing = treeRead(() => readdir(dir, { withFileTypes: true }));
  // Both settle before either is awaited, so a bad state.yaml is reported first, as when it was read first.
  await Promise.allSettled([stateRead, listing]);
  const state = await stateRead;
  const entries = await listing;
  const forks = entries.map(() => fork(ctx));
  const reads = await settleInOrder(entries.map((entry, i) => readEntry(dir, entry, state, forks[i], reserved)));
  const claimed = new Set<string>();
  const named: Array<{ name: string; node: RuleNode }> = [];
  reads.forEach((read, i) => {
    merge(ctx, forks[i]);
    named.push(...read.named);
    if (read.claimed) claimed.add(read.claimed);
  });
  named.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { state, named, claimed };
}

/** The nodes one directory entry contributes to its folder, and the id of the state row it claims there. */
interface EntryRead {
  named: Array<{ name: string; node: RuleNode }>;
  claimed?: string;
}

async function readEntry(dir: string, entry: Dirent, state: StateFile, ctx: ReadContext, reserved?: string): Promise<EntryRead> {
  const path = join(dir, entry.name);
  if (entry.isDirectory()) {
    if (entry.name === reserved) {
      const inner = await readFolder(path, ctx);
      warnOrphanRows(path, inner, ctx.warnings);
      return { named: inner.named };
    }
    const node = await readFolderNode(path, ctx);
    return { named: node ? [{ name: entry.name, node }] : [] };
  }
  if (!entry.isFile() || !entry.name.endsWith(".md") || entry.name === "index.md") return { named: [] };
  const name = entry.name.slice(0, -".md".length);
  const node = readNode(path, name, (await readIfExists(path)) ?? "", state, ctx);
  return node ? { named: [{ name, node }], claimed: node.id } : { named: [] };
}

async function readFolderNode(dir: string, ctx: ReadContext): Promise<RuleNode | null> {
  const indexPath = join(dir, "index.md");
  const text = await readIfExists(indexPath);
  if (text === null) {
    ctx.warnings.push({ path: dir, message: "Folder has no index.md; skipped with its contents", skipped: true });
    return null;
  }
  const folder = await readFolder(dir, ctx);
  const node = readNode(indexPath, basename(dir), text, folder.state, ctx);
  if (!node) return null;
  folder.claimed.add(node.id);
  ctx.folders?.set(node.id, dir);
  warnOrphanRows(dir, folder, ctx.warnings);
  const extra = extraTopLevelKeys(folder.state);
  if (extra) ctx.folderState?.nodes.set(node.id, extra);
  if (folder.named.length) node.children = childrenOf(folder);
  return node;
}

function warnOrphanRows(dir: string, folder: FolderRead, warnings: ParseWarning[]): void {
  for (const id of Object.keys(folder.state.items)) {
    if (!folder.claimed.has(id)) {
      warnings.push({ path: join(dir, STATE_FILE_NAME), message: `State row "${id}" matches no node in this folder` });
    }
  }
}

/** One node: validated intent from `text`, the contents of `path`, merged with its row in `state`. */
function readNode(path: string, name: string, text: string, state: StateFile, ctx: ReadContext): RuleNode | null {
  const { warnings } = ctx;
  const before = warnings.length;
  const fm = parseFrontmatter(text, path, warnings);
  if (!fm) {
    markSkipped(warnings, before);
    return null;
  }
  dropNonObjectRun(fm, path, warnings);
  dropNonBooleanPrioritized(fm, path, warnings);
  dropStateFields(fm, path, warnings);
  const body = bodyOf(text);
  const intent = NodeIntentSchema.safeParse(body ? { ...fm, body } : fm);
  if (!intent.success) {
    warnings.push({ path, message: `Invalid node intent, skipped: ${issues(intent.error.issues)}`, skipped: true });
    return null;
  }
  if (intent.data.slug !== name) {
    warnings.push({ path, message: `Frontmatter slug "${intent.data.slug}" differs from the stored name "${name}"` });
  }
  // State is tool-written and authoritative for its fields; an absent row reads as pending.
  const row = state.items[intent.data.id];
  if (row) ctx.stateRows?.set(intent.data.id, row);
  return { status: "pending", ...intent.data, ...row } as RuleNode;
}

/**
 * Remove a `run` that is not a plain object before intent validation, as the
 * v1 parser does: a hand-edited `run:` with no value (null) or `run: heavy`
 * would otherwise fail the whole node and hide it with its subtree. Null is
 * dropped silently; anything else warns. An object, even an invalid one, is
 * kept for the `run-settings` rule to report.
 */
function dropNonObjectRun(fm: Record<string, unknown>, path: string, warnings: ParseWarning[]): void {
  const run = fm.run;
  if (run === undefined || (typeof run === "object" && run !== null && !Array.isArray(run))) return;
  delete fm.run;
  if (run !== null) warnings.push({ path, message: `Ignoring run on item id=${String(fm.id)}: expected an object` });
}

/**
 * Remove a `prioritized` that is not a boolean before intent validation, for
 * the reason {@link dropNonObjectRun} gives: a hand-edited `prioritized: True`
 * (a string in YAML), `"true"`, `1` or an empty value would otherwise fail the
 * whole change and hide it with its tasks. Each warns; none is coerced, so a
 * typo reads as unflagged rather than as a guess.
 */
function dropNonBooleanPrioritized(fm: Record<string, unknown>, path: string, warnings: ParseWarning[]): void {
  if (!Object.hasOwn(fm, "prioritized") || typeof fm.prioritized === "boolean") return;
  const value = fm.prioritized;
  delete fm.prioritized;
  warnings.push({ path, message: `Ignoring prioritized on item id=${String(fm.id)}: expected true or false, got ${JSON.stringify(value)}` });
}

/**
 * Remove `state.yaml` fields from frontmatter before intent validation. Intent
 * is passthrough, so a hand-edited `status: completed` would otherwise stand
 * in for a missing state row; state.yaml stays the only source of state.
 */
function dropStateFields(fm: Record<string, unknown>, path: string, warnings: ParseWarning[]): void {
  for (const key of Object.keys(fm)) {
    if (!Object.hasOwn(ItemStateSchema.shape, key)) continue;
    delete fm[key];
    warnings.push({ path, message: `Ignoring state field "${key}" in frontmatter on item id=${String(fm.id)}: state lives in state.yaml` });
  }
}

// ── Shared ───────────────────────────────────────────────────────

/** Markdown below the frontmatter, without the blank line after `---`. */
function bodyOf(text: string): string | undefined {
  const match = /^\s*---\n[\s\S]*?\n---[^\S\n]*(?:\n|$)/.exec(text);
  const body = match ? text.slice(match[0].length).replace(/^\n+/, "").trimEnd() : "";
  return body === "" ? undefined : body;
}

function issues(list: ReadonlyArray<{ path: PropertyKey[]; message: string }>): string {
  return list.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    await treeRead(() => readdir(path));
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return false;
    throw err;
  }
}

/**
 * A tree file's text with CRLF read as LF: a Windows checkout without the
 * eol=lf pins hands it over as CRLF, which must load into the same model
 * (bodies included) as the LF file the writer produces.
 */
async function readIfExists(path: string): Promise<string | null> {
  try {
    return (await treeRead(() => readFile(path, "utf-8"))).replace(/\r\n/g, "\n");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "EISDIR") return null;
    throw err;
  }
}
