/**
 * How the code is organized, what is worth fixing in it, and what the project
 * has in place for a release: the `code`, `finding` and `check` records, from
 * the last analysis. Pure but for {@link readCode}.
 *
 * @module web/server/app/code
 */

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, posix } from "node:path";
import { DATA_FILES, isRecord } from "../../shared/index.js";
import type { AppEdge, AppGap, AppNode } from "../../shared/index.js";
import { deriveNeedsWork } from "../domain-gateway.js";
import type { Manifest, ReadinessScore, Zones } from "../domain-gateway.js";
import { errorMessage } from "../response-utils.js";
import { sayFinding, type NameOf } from "./code-findings.js";
import type { GroupRecords } from "./group.js";
import type { ReadFiles } from "./kept.js";
import { counted, isPlain } from "./plain.js";
import { clip } from "./plan.js";
import type { Missing } from "./reading.js";

const MOST_GROUPS = 40;
const MOST_FINDINGS = 40;

export interface Analysis {
  zones: Zones;
  manifest: Manifest | null;
  readiness: ReadinessScore | null;
}

type Zone = Zones["zones"][number];

/** The last analysis. Null when there is none. Throws when it is there and cannot be read. */
export async function readCode(svDir: string, files: ReadFiles): Promise<Analysis | null> {
  const [zones, manifest, readiness] = [DATA_FILES.zones, DATA_FILES.manifest, DATA_FILES.readiness].map((name) => join(svDir, name));
  for (const path of [zones!, manifest!, readiness!]) files.watch(path);
  const found = await jsonAt(zones!);
  return found ? {
    zones: found as Zones,
    manifest: (await jsonAt(manifest!)) as Manifest | null,
    // Without it only the checklist is missing.
    readiness: (await jsonAt(readiness!).catch((err: unknown) => {
      console.warn(`[app-state] the release checklist could not be read: ${errorMessage(err)}`);
      return null;
    })) as ReadinessScore | null,
  } : null;
}

/** Null only when the file is not there. */
async function jsonAt(path: string): Promise<unknown> {
  let value: unknown;
  try {
    value = JSON.parse(await readFile(path, "utf-8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  if (!isRecord(value)) throw new Error("it does not hold an analysis");
  return value;
}

/** Said beside the records of an analysis that was read before the last one could not be. */
export const CODE_FROM_BEFORE: AppGap = {
  about: "code", said: "What is known about the code could not be read again, so this is from before.",
};

/** What is said while there is no analysis to show. */
export function codeGap(missing: Missing): AppGap {
  return {
    about: "code",
    said: missing === "not yet" ? "The code has not been read yet."
      : missing === "failed" ? "What is known about the code could not be read."
        : "This project's code has not been analyzed yet.",
  };
}

export function composeCode({ zones, manifest, readiness }: Analysis): GroupRecords {
  const shown = zones.zones.filter((z) => z.files.length > 0 && !z.files.every(isTest))
    .sort((a, b) => b.files.length - a.files.length || a.id.localeCompare(b.id));
  const names = new Map(shown.map((z) => [z.id, nameOf(z)]));
  const sent = shown.slice(0, MOST_GROUPS);
  const ids = new Set(sent.map((z) => z.id));
  const links = linksBetween(zones, ids);
  const tiers = new Map(sent.map((z) => [z.id, tierOf(z, links)]));
  const nodes: AppNode[] = [...sent]
    .sort((a, b) => TIERS.indexOf(tiers.get(a.id)!) - TIERS.indexOf(tiers.get(b.id)!))
    .map((z, order) => ({
      id: codeId(z.id), kind: "code", label: names.get(z.id)!, one: aboutOf(z), files: z.files.length, tier: tiers.get(z.id), order,
    }));
  const edges: AppEdge[] = links.map(({ from, to }) => ({ kind: "relies-on", from: codeId(from), to: codeId(to) }));

  const found = findingsIn(zones, manifest, sent, (id) => names.get(id));
  const checks = checksOf(readiness);
  const more = { code: shown.length - sent.length, finding: found.leftOut };
  return {
    nodes: [...nodes, ...found.nodes, ...checks],
    edges: [...edges, ...found.edges],
    gaps: checks.length > 0 ? [] : [{ about: "code", said: "What this project has in place for a release is not known." }],
    more: Object.fromEntries(Object.entries(more).filter(([, n]) => n > 0)),
  };
}

const codeId = (zone: string): string => `code:${zone}`;

/* ------------------------------------------------------------ groups */

const TEST_FOLDER = /(?:^|\/)(?:tests?|__tests__|specs?|e2e|testdata|(?:__)?(?:fixtures|mocks)(?:__)?)\//i;
const TEST_FILE = /(?:[._-](?:test|spec)\.[^/]+|(?:^|\/)test_[^/]+\.py|Tests?\.(?:java|cs|php|swift))$/;

function isTest(file: string): boolean {
  return TEST_FOLDER.test(file) || TEST_FILE.test(file);
}

/** The recorded name, unless it has one of n-dx's own words in it. */
function nameOf(zone: Zone): string {
  const name = clip(zone.name, 60);
  if (name && isPlain(name.replace(/hench|sourcevision/gi, ""))) return name;
  const folder = folderOf(zone.files);
  return folder ? clip(`Files in ${folder}`, 60) : "Other files";
}

/** What an analysis writes when it has no better words: counts, and lists of files and neighbors. */
const LISTING = /^\d+ files?\b|^non-source files|^project configuration|\bentry points?\b|\(\+\d+ more\)|:\s+\S+\.\w+\b/i;

/** The recorded description when it is a plain sentence. Otherwise how many files there are, and where. */
function aboutOf(zone: Zone): string {
  const sentence = /^.+?[.!?](?=\s|$)/s.exec(zone.description ?? "")?.[0] ?? zone.description ?? "";
  if (sentence.trim() && !LISTING.test(sentence) && !sentence.includes("/") && isPlain(sentence)) {
    return clip(sentence.replace(/\s*—\s*/g, ", "), 200);
  }
  const folder = folderOf(zone.files);
  return `${counted(zone.files.length, "file")}${folder ? `${zone.files.length === 1 ? "" : ", mostly"} in the ${folder} folder` : ""}.`;
}

/** Folders whose name says nothing. */
const PLAIN_FOLDERS = new Set(["src", "lib", "app", "main", "source", "dist"]);
const MOST_OF = 0.6;

/** The name of the deepest folder most of the files are in, when it says something. */
function folderOf(files: readonly string[]): string | undefined {
  let inside = files.map((f) => posix.dirname(f).split("/").filter((part) => part !== "."));
  let name: string | undefined;
  for (;;) {
    const counts = new Map<string, number>();
    for (const [next] of inside) if (next !== undefined) counts.set(next, (counts.get(next) ?? 0) + 1);
    const [folder, count] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
    if (count < files.length * MOST_OF) return name;
    if (!PLAIN_FOLDERS.has(folder)) name = folder;
    inside = inside.filter(([next]) => next === folder).map((parts) => parts.slice(1));
  }
}

interface Link {
  from: string;
  to: string;
}

/** Which group relies on which, once for each pair. What only a test needs does not count. */
function linksBetween(zones: Zones, ids: ReadonlySet<string>): Link[] {
  const links = new Map<string, Link>();
  for (const { from, fromZone, toZone } of zones.crossings) {
    if (fromZone === toZone || !ids.has(fromZone) || !ids.has(toZone) || isTest(from)) continue;
    links.set(JSON.stringify([fromZone, toZone]), { from: fromZone, to: toZone });
  }
  return [...links.values()];
}

const TIERS = ["seen", "underneath", "shared"] as const;
const SEEN_FILE = /\.(?:tsx|jsx|vue|svelte|astro|html|css|scss)$|(?:^|\/)(?:pages|views|screens|components|templates)\//i;

/** "seen": mostly what somebody looks at. "shared": several groups rely on it, and more than it relies on. */
function tierOf(zone: Zone, links: readonly Link[]): (typeof TIERS)[number] {
  if (zone.files.filter((f) => SEEN_FILE.test(f)).length * 2 >= zone.files.length) return "seen";
  const users = links.filter((l) => l.to === zone.id).length;
  return users >= 3 && users > links.filter((l) => l.from === zone.id).length ? "shared" : "underneath";
}

/* ---------------------------------------------------------- findings */

/** The findings that need work by the dashboard's own rule, worst first. `leftOut` counts those not sent. */
function findingsIn(
  zones: Zones, manifest: Manifest | null, sent: readonly Zone[], nameOf: NameOf,
): { nodes: AppNode[]; edges: AppEdge[]; leftOut: number } {
  const all = zones.findings ?? [];
  const groupOfFile = new Map(sent.flatMap((z) => z.files.map((f) => [f, z.id] as const)));
  const ids = new Set(sent.map((z) => z.id));
  const listed = new Set(deriveNeedsWork(zones, { manifest }).items.flatMap((item) => item.findings));
  const bad = [...listed].sort((a, b) => a - b).map((i) => all[i]!).filter((f) => f.severity === "critical" || f.severity === "warning");

  const nodes = new Map<string, AppNode>();
  const edges: AppEdge[] = [];
  let leftOut = 0;
  for (const finding of [...bad.filter((f) => f.severity === "critical"), ...bad.filter((f) => f.severity !== "critical")]) {
    const said = sayFinding(finding, nameOf);
    const places = said ? [...said.files.map((f) => groupOfFile.get(f)), ...said.groups] : [];
    const groups = new Set(places.filter((g): g is string => g !== undefined && ids.has(g)));
    const id = said && `finding:${createHash("sha256").update(said.key).digest("hex").slice(0, 12)}`;
    if (id && nodes.has(id)) continue;
    // Without a place to show it in, nobody could find it.
    if (!said || !id || groups.size === 0 || nodes.size === MOST_FINDINGS) {
      leftOut++;
      continue;
    }
    const weight = finding.severity === "critical" ? "serious" : "worth a look";
    nodes.set(id, { id, kind: "finding", label: clip(said.label, 120), why: said.why, fix: said.fix, weight, state: "open" });
    for (const group of groups) edges.push({ kind: "found-in", from: id, to: codeId(group) });
  }
  return { nodes: [...nodes.values()], edges, leftOut };
}

/* ------------------------------------------------------------ checks */

/**
 * Each thing to have before a release, the score from which what its words
 * claim was found, and what the analysis says is missing when it was not.
 */
const CHECKS: ReadonlyArray<[keyof ReadinessScore["dimensions"], string, number, RegExp?]> = [
  ["testing", "Automatic tests", 50],
  // Below it, nothing starts them on its own or they run no test.
  ["ci", "Checks run on every change", 90],
  ["cd", "One-step release", 50],
  ["rollback", "A way to roll a release back", 60],
  ["migrations", "Database changes are scripted", 50],
  ["featureFlags", "Feature switches", 50],
  // Below it, they only advise.
  ["qualityGates", "Quality checks before merging", 80],
  ["observability", "Error monitoring", 70, /^Nothing reports errors/],
  ["agentSafety", "Limits on what the AI can touch", 80],
];

function checksOf(readiness: ReadinessScore | null): AppNode[] {
  return CHECKS.flatMap(([name, label, from, missing], order) => {
    const found = readiness?.dimensions?.[name];
    if (!found) return [];
    const inPlace = found.score >= from && !(missing && found.gaps.some((gap) => missing.test(gap.summary)));
    return [{ id: `check:${name}`, kind: "check" as const, label, inPlace, order }];
  });
}
