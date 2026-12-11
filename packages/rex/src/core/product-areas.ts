/**
 * Areas for the product layer: proposing them from the code, and adding them.
 *
 * A fresh v2 project has an empty product layer, so nothing can be placed
 * (`canPlaceChanges`). {@link scanForAreas} proposes areas from what the
 * codebase already shows, and {@link addAreas} writes the ones a person
 * accepts, or one typed by hand.
 *
 * The scan is rules only: no model call, so it is repeatable and free. It
 * reads sourcevision's `zones.json` off disk (rex never imports sourcevision),
 * preferring the analysis's own `areas` grouping, then its zones, and with no
 * analysis the repository's folders that hold source files: its workspace
 * packages together with its source and top-level folders.
 * A proposal with the name of a live area is reported as skipped, never
 * proposed. One that only resembles a live area is a look-alike: reported
 * apart, for a person to decide, and never written by the scan itself. An
 * empty map always gets at least one proposal.
 *
 * Every area is added with one seed capability: a change is placed on a
 * capability or constraint, never on an area, so an area alone would still
 * leave the Inbox with nowhere to go.
 *
 * @module rex/core/product-areas
 */

import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { resolveLayout } from "@n-dx/llm-client";
import type { RuleNode, V2Tree } from "../schema/v2-rules.js";
import { freeSlug, stampMet } from "./apply-amendments.js";
import { findDuplicateItem } from "./duplicate-match.js";

/** Most areas one scan proposes: sourcevision groups zones into 4 to 10 areas, and a map past that is hard to place on. */
export const MAX_SCANNED_AREAS = 10;
/** A zone or folder with fewer source files than this is not a part of the product on its own. */
const MIN_AREA_FILES = 3;

const SV_ZONES_FILE = "zones.json";
const SV_MANIFEST_FILE = "manifest.json";
/** Folders that hold one deployable or library per subfolder. */
const WORKSPACE_DIRS = ["packages", "apps", "services", "libs"];
const IGNORED_DIRS = new Set(["node_modules", "dist", "build", "out", "coverage", "target", "vendor", "tests", "test", "__tests__", "fixtures", "docs"]);
const TEST_PATH = /(?:^|\/)(?:tests?|__tests__|fixtures|e2e)\/|\.(?:test|spec)\.[a-z]+$/i;
/** What counts as source when the folders are read without an analysis. */
const SOURCE_EXTENSIONS = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".vue", ".svelte", ".py", ".go", ".rs", ".java", ".kt", ".scala", ".rb", ".php",
  ".cs", ".fs", ".swift", ".m", ".c", ".cc", ".cpp", ".h", ".hpp", ".ex", ".exs", ".erl", ".clj", ".dart", ".lua", ".sh", ".sql", ".tf",
]);
/** Directory entries one folder scan reads before it stops counting: the scan stays quick on a huge tree. */
const FOLDER_SCAN_BUDGET = 20_000;

/** Where a proposed area came from. */
export type AreaScanSource = "sourcevision-area" | "sourcevision-zone" | "folder" | "project";

export interface ScannedArea {
  title: string;
  summary: string;
  source: AreaScanSource;
  /** What it was read from: a sourcevision area or zone id, or a folder path. */
  evidence: string;
  /** Source files behind it; 0 when unknown. */
  files: number;
}

/** A proposal that resembles a live area without sharing its name. */
export interface LookalikeArea extends ScannedArea {
  /** The live area it resembles. */
  resembles: string;
}

export interface AreaScanResult {
  /** Whether a sourcevision analysis with zones was readable. */
  analysisPresent: boolean;
  /** What the proposals were read from: the analysis, or the folders when it is absent or has no zone large enough. */
  basis: "analysis" | "folders";
  /** When that analysis ran, as it recorded itself. */
  analyzedAt?: string;
  areas: ScannedArea[];
  /** Proposals dropped because a live area, or an earlier proposal, has that name. */
  skipped: { title: string; duplicateOf: string }[];
  /** Proposals that resemble a live area. Not in `areas`: a person decides whether each is new. */
  lookalikes: LookalikeArea[];
  /** Candidates after this page, including look-alikes. */
  more: number;
  /** Offset for the next page against the same inputs. */
  nextOffset?: number;
}

export interface AreaScanOptions {
  offset?: number;
  limits?: { title: number; summary: number };
}

/** What a proposal is compared with: a live area's title and summary. */
export interface ExistingArea {
  title: string;
  summary?: string;
}

/** `zones.json` as read: nothing about it is trusted, so every field is checked where it is used. */
interface ZoneShape {
  id?: unknown;
  name?: unknown;
  description?: unknown;
  files?: unknown;
}

interface ZoneAreaShape {
  id?: unknown;
  name?: unknown;
  zones?: unknown;
  nameSource?: unknown;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf-8"));
  } catch {
    return undefined;
  }
}

function objects<T>(value: unknown): T[] {
  return Array.isArray(value) ? value.filter((v): v is T => v !== null && typeof v === "object") : [];
}

function sourceFileCount(files: unknown): number {
  if (!Array.isArray(files)) return 0;
  return files.filter((f) => typeof f === "string" && !TEST_PATH.test(f.replace(/\\/g, "/"))).length;
}

function listed(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function titleCase(name: string): string {
  const words = name.replace(/^@[^/]+\//, "").split(/[-_.\s]+/).filter(Boolean);
  return words.map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
}

function bySize(a: ScannedArea, b: ScannedArea): number {
  return b.files - a.files || a.title.localeCompare(b.title);
}

/** Areas from an analysis: its own `areas` grouping when it has one, else its zones. Test-only groups are left out. */
export function areasFromZones(parsed: unknown): ScannedArea[] {
  const zones = objects<ZoneShape>(Array.isArray(parsed) ? parsed : (parsed as { zones?: unknown } | undefined)?.zones);
  const zoneById = new Map(zones.filter((z) => text(z.id)).map((z) => [text(z.id), z]));
  const groups = objects<ZoneAreaShape>((parsed as { areas?: unknown } | undefined)?.areas);

  const fromGroups = groups.flatMap((group): ScannedArea[] => {
    const name = text(group.name);
    if (!name || group.nameSource === "tests") return [];
    const ids = Array.isArray(group.zones) ? group.zones : [];
    const members = ids.map((id) => zoneById.get(text(id))).filter((z): z is ZoneShape => !!z);
    const real = members.filter((z) => sourceFileCount(z.files) >= 1);
    const files = real.reduce((sum, z) => sum + sourceFileCount(z.files), 0);
    if (files < MIN_AREA_FILES) return [];
    const names = real.map((z) => text(z.name) || text(z.id)).filter(Boolean).slice(0, 4);
    return [{
      title: name,
      summary: `The ${name} part of the codebase: the ${listed(names)} zone${names.length === 1 ? "" : "s"} (${files} source files).`,
      source: "sourcevision-area",
      evidence: text(group.id) || name,
      files,
    }];
  });
  if (fromGroups.length > 0) return fromGroups.sort(bySize);

  return zones
    .flatMap((zone): ScannedArea[] => {
      const name = text(zone.name);
      const files = sourceFileCount(zone.files);
      if (!name || files < MIN_AREA_FILES) return [];
      const description = text(zone.description);
      return [{
        title: name,
        summary: description ? `${description.replace(/[.\s]+$/, "")}.` : `The ${name} zone (${files} source files).`,
        source: "sourcevision-zone",
        evidence: text(zone.id) || name,
        files,
      }];
    })
    .sort(bySize);
}

async function subdirectories(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory() && !e.name.startsWith(".") && !IGNORED_DIRS.has(e.name.toLowerCase()))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

/** Source files under `dir`, tests and ignored folders left out. Stops counting once `budget` runs out. */
async function countSourceFiles(dir: string, rel: string, budget: { left: number }): Promise<number> {
  if (budget.left <= 0) return 0;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  let count = 0;
  for (const entry of entries) {
    if (--budget.left < 0) break;
    const path = `${rel}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!entry.name.startsWith(".") && !IGNORED_DIRS.has(entry.name.toLowerCase())) count += await countSourceFiles(join(dir, entry.name), path, budget);
    } else if (entry.isFile() && SOURCE_EXTENSIONS.has(extname(entry.name).toLowerCase()) && !TEST_PATH.test(path)) {
      count++;
    }
  }
  return count;
}

/** One area per folder of `parent` that holds source files; a folder of images or docs is not a part of the product. */
async function folderAreas(dir: string, parent: string, skip: readonly string[] = []): Promise<ScannedArea[]> {
  const out: ScannedArea[] = [];
  for (const name of await subdirectories(parent ? join(dir, parent) : dir)) {
    if (skip.includes(name)) continue;
    const path = parent ? `${parent}/${name}` : name;
    const files = await countSourceFiles(join(dir, path), path, { left: FOLDER_SCAN_BUDGET });
    if (files === 0) continue;
    out.push({ title: titleCase(name), summary: `The code under ${path} (${files} source file${files === 1 ? "" : "s"}).`, source: "folder", evidence: path, files });
  }
  return out;
}

/**
 * Areas from the folders: the workspace packages, the children of `src`, and
 * the top-level folders, together. A container whose children became areas is
 * not also proposed whole. Without a workspace package, one part alone is not
 * a split, so it is left to {@link projectArea}.
 */
async function areasFromFolders(dir: string): Promise<ScannedArea[]> {
  const containers = [...WORKSPACE_DIRS, "src"];
  const children = await Promise.all(containers.map((container) => folderAreas(dir, container)));
  const expanded = containers.filter((_, i) => children[i].length > 0);
  const top = await folderAreas(dir, "", expanded);
  const parts = [...children.flat(), ...top];
  const hasPackage = expanded.some((container) => container !== "src");
  return hasPackage || parts.length >= 2 ? parts.sort(bySize) : [];
}

/** The one area an empty map gets when the code shows no parts: the project itself. */
async function projectArea(dir: string): Promise<ScannedArea> {
  const pkg = (await readJson(join(dir, "package.json"))) as { name?: unknown } | undefined;
  const name = typeof pkg?.name === "string" && pkg.name.trim() ? pkg.name : basename(dir);
  const title = titleCase(name) || "Product";
  return { title, summary: `Everything ${title} does. Split it into areas as its parts become clear.`, source: "project", evidence: ".", files: 0 };
}

/** A title as the scan and {@link addAreas} both compare it: case and spacing ignored. */
function titleKey(title: string): string {
  return title.replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Sort proposals against the live areas. One with the name of a live area or
 * of an earlier proposal is skipped. One that only resembles a live area
 * ("Web" beside "Webhooks") is a look-alike: the match is a guess, so it is
 * reported for a person to decide. Exact matches are listed separately.
 * A page has up to {@link MAX_SCANNED_AREAS} candidates, with new areas
 * first and any remaining candidates counted in `more`.
 */
export function dedupeProposedAreas(
  candidates: readonly ScannedArea[],
  existing: readonly ExistingArea[],
  offset = 0,
): Pick<AreaScanResult, "areas" | "skipped" | "lookalikes" | "more" | "nextOffset"> {
  const areas: ScannedArea[] = [];
  const skipped: AreaScanResult["skipped"] = [];
  const lookalikes: LookalikeArea[] = [];
  const known = existing.map((a) => ({ title: a.title, description: a.summary }));
  const seen = new Map<string, string>();
  for (const candidate of candidates) {
    const key = titleKey(candidate.title);
    const same = existing.find((a) => titleKey(a.title) === key)?.title ?? seen.get(key);
    if (same !== undefined) {
      skipped.push({ title: candidate.title, duplicateOf: same });
      continue;
    }
    seen.set(key, candidate.title);
    const resembles = findDuplicateItem({ title: candidate.title, description: candidate.summary }, known)?.item.title;
    if (resembles !== undefined) lookalikes.push({ ...candidate, resembles });
    else areas.push(candidate);
  }
  const end = offset + MAX_SCANNED_AREAS;
  const more = Math.max(0, areas.length + lookalikes.length - end);
  return {
    areas: areas.slice(offset, end),
    skipped,
    lookalikes: lookalikes.slice(Math.max(0, offset - areas.length), Math.max(0, end - areas.length)),
    more,
    ...(more > 0 ? { nextOffset: end } : {}),
  };
}

function limitText(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…`;
}

function fitProposal(area: ScannedArea, limits: AreaScanOptions["limits"]): ScannedArea {
  const title = area.title.replace(/\s+/g, " ").trim();
  return {
    ...area,
    title: limits ? limitText(title, limits.title) : title,
    summary: limits ? limitText(area.summary, limits.summary) : area.summary,
  };
}

/**
 * Propose areas for the product layer of the project at `dir`. Writes nothing.
 * `product` is the product layer as loaded; its live areas are what a proposal
 * must not duplicate.
 */
export async function scanForAreas(
  dir: string,
  product: readonly RuleNode[] = [],
  { offset = 0, limits }: AreaScanOptions = {},
): Promise<AreaScanResult> {
  const existing = liveAreas(product);
  const svDir = resolveLayout(dir).sourcevisionDir;
  const parsed = await readJson(join(svDir, SV_ZONES_FILE));
  const manifest = (await readJson(join(svDir, SV_MANIFEST_FILE))) as { analyzedAt?: unknown } | undefined;
  const fromAnalysis = parsed === undefined ? [] : areasFromZones(parsed);
  // An analysis can be there and still give no area: every zone of a small project is under the file minimum.
  const analysisPresent = objects(Array.isArray(parsed) ? parsed : (parsed as { zones?: unknown } | undefined)?.zones).length > 0;
  const basis = fromAnalysis.length > 0 ? "analysis" : "folders";
  const candidates = basis === "analysis" ? fromAnalysis : await areasFromFolders(dir);

  const proposals = candidates.map((area) => fitProposal(area, limits)).filter((area) => area.title);
  if (proposals.length === 0 && existing.length === 0) proposals.push(fitProposal(await projectArea(dir), limits));
  return {
    analysisPresent,
    basis,
    ...(analysisPresent && typeof manifest?.analyzedAt === "string" ? { analyzedAt: manifest.analyzedAt } : {}),
    ...dedupeProposedAreas(proposals, existing, offset),
  };
}

// ── Adding areas ─────────────────────────────────────────────────

export interface NewArea {
  title: string;
  summary?: string;
  /** Provenance kept on the node, e.g. `area-scan`. */
  source?: string;
}

export interface AddedArea {
  id: string;
  title: string;
  slug: string;
  /** The seed capability changes are placed on. */
  capabilityId: string;
}

export interface AddAreasResult {
  tree: V2Tree;
  added: AddedArea[];
  /** Inputs left out: an empty title, or a title a live area already has. */
  skipped: { title: string; reason: "empty-title" | "duplicate" }[];
}

export interface AddAreasOptions {
  /** Id source; tests pin it. */
  newId?: () => string;
}

/** The live areas of a product layer. */
function liveAreas(product: readonly RuleNode[]): ExistingArea[] {
  return product
    .filter((n) => n.type === "area" && n.status !== "deleted")
    .map((n) => ({ title: n.title, ...(typeof n.summary === "string" ? { summary: n.summary } : {}) }));
}

/**
 * `tree` with `areas` appended to the product layer, each holding one seed
 * capability. Returns a new tree; the input is not mutated. An area whose
 * title a live area already has (case and spacing ignored, as the scan
 * compares them) is skipped, so a repeated request adds nothing twice.
 */
export function addAreas(tree: V2Tree, areas: readonly NewArea[], options: AddAreasOptions = {}): AddAreasResult {
  const newId = options.newId ?? randomUUID;
  const product = [...tree.product];
  const added: AddedArea[] = [];
  const skipped: AddAreasResult["skipped"] = [];
  const taken = new Set(liveAreas(product).map((a) => titleKey(a.title)));

  for (const input of areas) {
    const title = input.title.replace(/\s+/g, " ").trim();
    if (!title) {
      skipped.push({ title: input.title, reason: "empty-title" });
      continue;
    }
    const key = titleKey(title);
    if (taken.has(key)) {
      skipped.push({ title, reason: "duplicate" });
      continue;
    }
    taken.add(key);

    const capabilityTitle = `${title} as built`;
    const capabilityId = newId();
    const capability = {
      id: capabilityId,
      type: "capability",
      title: capabilityTitle,
      slug: freeSlug(capabilityTitle, capabilityId, []),
      statement: `The product keeps the behaviour ${title} has today, until a change amends it.`,
      status: "pending",
    } as RuleNode;
    stampMet(capability);

    const id = newId();
    const summary = input.summary?.trim();
    const area = {
      id,
      type: "area",
      title,
      slug: freeSlug(title, id, product),
      ...(summary ? { summary } : {}),
      ...(input.source ? { source: input.source } : {}),
      children: [capability],
    } as RuleNode;
    product.push(area);
    added.push({ id, title, slug: area.slug, capabilityId });
  }
  return { tree: { ...tree, product }, added, skipped };
}
