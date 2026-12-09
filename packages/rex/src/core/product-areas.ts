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
 * analysis the repository's package or source folders. A proposal that
 * duplicates a live area is reported as skipped, never proposed. An empty map
 * always gets at least one proposal.
 *
 * Every area is added with one seed capability: a change is placed on a
 * capability or constraint, never on an area, so an area alone would still
 * leave the Inbox with nowhere to go.
 *
 * @module rex/core/product-areas
 */

import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { basename, join } from "node:path";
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

export interface AreaScanResult {
  /** Whether a sourcevision analysis was readable. Without one the folders are read instead. */
  analysisPresent: boolean;
  /** When that analysis ran, as it recorded itself. */
  analyzedAt?: string;
  areas: ScannedArea[];
  /** Proposals dropped because a live area already covers them. */
  skipped: { title: string; duplicateOf: string }[];
}

/** What a proposal is compared with: a live area's title and summary. */
export interface ExistingArea {
  title: string;
  summary?: string;
}

interface ZoneShape {
  id?: string;
  name?: string;
  description?: string;
  files?: string[];
}

interface ZoneAreaShape {
  id?: string;
  name?: string;
  zones?: string[];
  files?: number;
  nameSource?: string;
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

function sourceFileCount(files: readonly string[] | undefined): number {
  return (files ?? []).filter((f) => typeof f === "string" && !TEST_PATH.test(f.replace(/\\/g, "/"))).length;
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
  const zoneById = new Map(zones.filter((z) => z.id).map((z) => [z.id as string, z]));
  const groups = objects<ZoneAreaShape>((parsed as { areas?: unknown } | undefined)?.areas);

  const fromGroups = groups.flatMap((group): ScannedArea[] => {
    const name = group.name?.trim();
    if (!name || group.nameSource === "tests") return [];
    const members = (group.zones ?? []).map((id) => zoneById.get(id)).filter((z): z is ZoneShape => !!z);
    const real = members.filter((z) => sourceFileCount(z.files) >= 1);
    const files = real.reduce((sum, z) => sum + sourceFileCount(z.files), 0);
    if (files < MIN_AREA_FILES) return [];
    const names = real.map((z) => z.name ?? z.id ?? "").filter(Boolean).slice(0, 4);
    return [{
      title: name,
      summary: `The ${name} part of the codebase: the ${listed(names)} zone${names.length === 1 ? "" : "s"} (${files} source files).`,
      source: "sourcevision-area",
      evidence: group.id ?? name,
      files,
    }];
  });
  if (fromGroups.length > 0) return fromGroups.sort(bySize);

  return zones
    .flatMap((zone): ScannedArea[] => {
      const name = zone.name?.trim();
      const files = sourceFileCount(zone.files);
      if (!name || files < MIN_AREA_FILES) return [];
      const description = zone.description?.trim();
      return [{
        title: name,
        summary: description ? `${description.replace(/[.\s]+$/, "")}.` : `The ${name} zone (${files} source files).`,
        source: "sourcevision-zone",
        evidence: zone.id ?? name,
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

/** Areas from the folders alone: one per workspace package, else per folder under `src/`, else per top-level folder. */
async function areasFromFolders(dir: string): Promise<ScannedArea[]> {
  const out: ScannedArea[] = [];
  for (const workspace of WORKSPACE_DIRS) {
    for (const name of await subdirectories(join(dir, workspace))) {
      out.push({ title: titleCase(name), summary: `The code under ${workspace}/${name}.`, source: "folder", evidence: `${workspace}/${name}`, files: 0 });
    }
  }
  if (out.length > 0) return out;
  const underSrc = await subdirectories(join(dir, "src"));
  if (underSrc.length >= 2) {
    return underSrc.map((name) => ({ title: titleCase(name), summary: `The code under src/${name}.`, source: "folder", evidence: `src/${name}`, files: 0 }));
  }
  const top = (await subdirectories(dir)).filter((name) => name !== "src");
  if (top.length >= 2) {
    return top.map((name) => ({ title: titleCase(name), summary: `The code under ${name}.`, source: "folder", evidence: name, files: 0 }));
  }
  return [];
}

/** The one area an empty map gets when the code shows no parts: the project itself. */
async function projectArea(dir: string): Promise<ScannedArea> {
  const pkg = (await readJson(join(dir, "package.json"))) as { name?: unknown } | undefined;
  const name = typeof pkg?.name === "string" && pkg.name.trim() ? pkg.name : basename(dir);
  const title = titleCase(name) || "Product";
  return { title, summary: `Everything ${title} does. Split it into areas as its parts become clear.`, source: "project", evidence: ".", files: 0 };
}

/**
 * Drop proposals a live area or an earlier proposal already covers, and cap
 * the rest at {@link MAX_SCANNED_AREAS}. Pure: the reader hands it candidates.
 */
export function dedupeProposedAreas(
  candidates: readonly ScannedArea[],
  existing: readonly ExistingArea[],
): Pick<AreaScanResult, "areas" | "skipped"> {
  const areas: ScannedArea[] = [];
  const skipped: AreaScanResult["skipped"] = [];
  const known = existing.map((a) => ({ title: a.title, description: a.summary }));
  for (const candidate of candidates) {
    const proposal = { title: candidate.title, description: candidate.summary };
    // The closest live area is the one named: "Sourcevision" matches an area of that name before one that merely contains it.
    const duplicate =
      findDuplicateItem(proposal, known)?.item ?? areas.find((a) => a.title.toLowerCase() === candidate.title.toLowerCase());
    if (duplicate) skipped.push({ title: candidate.title, duplicateOf: duplicate.title });
    else if (areas.length < MAX_SCANNED_AREAS) areas.push(candidate);
  }
  return { areas, skipped };
}

/**
 * Propose areas for the product layer of the project at `dir`. Writes nothing.
 * `product` is the product layer as loaded; its live areas are what a proposal
 * must not duplicate.
 */
export async function scanForAreas(dir: string, product: readonly RuleNode[] = []): Promise<AreaScanResult> {
  const existing = liveAreas(product);
  const svDir = resolveLayout(dir).sourcevisionDir;
  const parsed = await readJson(join(svDir, SV_ZONES_FILE));
  const manifest = (await readJson(join(svDir, SV_MANIFEST_FILE))) as { analyzedAt?: unknown } | undefined;
  const fromAnalysis = parsed === undefined ? [] : areasFromZones(parsed);
  const analysisPresent = fromAnalysis.length > 0;
  const candidates = analysisPresent ? fromAnalysis : await areasFromFolders(dir);

  const { areas, skipped } = dedupeProposedAreas(candidates, existing);
  if (areas.length === 0 && existing.length === 0) areas.push(await projectArea(dir));
  return {
    analysisPresent,
    ...(analysisPresent && typeof manifest?.analyzedAt === "string" ? { analyzedAt: manifest.analyzedAt } : {}),
    areas,
    skipped,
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
 * title a live area already has (case ignored) is skipped, so a repeated
 * request adds nothing twice.
 */
export function addAreas(tree: V2Tree, areas: readonly NewArea[], options: AddAreasOptions = {}): AddAreasResult {
  const newId = options.newId ?? randomUUID;
  const product = [...tree.product];
  const added: AddedArea[] = [];
  const skipped: AddAreasResult["skipped"] = [];
  const taken = new Set(liveAreas(product).map((a) => a.title.trim().toLowerCase()));

  for (const input of areas) {
    const title = input.title.replace(/\s+/g, " ").trim();
    if (!title) {
      skipped.push({ title: input.title, reason: "empty-title" });
      continue;
    }
    if (taken.has(title.toLowerCase())) {
      skipped.push({ title, reason: "duplicate" });
      continue;
    }
    taken.add(title.toLowerCase());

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
