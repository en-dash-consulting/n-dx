/**
 * The Explain, Describe, Diagnose run and Plan packet builders.
 *
 * Each reads through a {@link PacketSources}, renders plain text sections in
 * order of importance (the cap trims from the end, see `packet.ts`) and makes
 * no LLM call. On a v2 tree the facts come from rex's own reports
 * (`capabilityReport`, `productReport`): status and health are rex's derived
 * values, never recomputed here. On a v1 tree an epic or feature stands where
 * a capability would.
 *
 * Design: local-design-workshop/docs/analysis/sidecar/README.md §3.
 */

import { capabilityReport, indexTree, isAppliedChange, productReport } from "../rex-gateway.js";
import type { RuleNode, V2Tree } from "../rex-gateway.js";
import { laneWorktreeNote } from "../../shared/index.js";
import { assemblePacket, type Packet, type PacketSection, type Staleness } from "./packet.js";
import { DESCRIBE_INSTRUCTIONS, DIAGNOSE_RUN_INSTRUCTIONS, EXPLAIN_INSTRUCTIONS, GUIDE_INSTRUCTIONS } from "./lens-instructions.js";
import type {
  PacketSources,
  PrdRead,
  ResolveRead,
  RunGateRead,
  RunLivenessRead,
  RunReviewRead,
  RunSettingsRead,
  RunsRead,
  RunVerdictRead,
  TaskRunRead,
} from "./packet-sources.js";

export const EXPLAIN_CAP = 8_000;
export const DESCRIBE_CAP = 8_000;
export const DIAGNOSE_RUN_CAP = 8_000;
export const GUIDE_CAP = 6_000;
export const PLAN_CAP = 10_000;

/** What the operator pointed the lens at: an item id, display id or alias. Plan may have none. */
export interface PacketTarget {
  ref?: string;
}

const FRESH: Staleness = { state: "fresh" };
const PRD_SOURCE = ".rex/ (live read)";

// ── Small helpers ────────────────────────────────────────────────────

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && v.trim() !== "") : [];
}

function oneLine(value: string, max = 200): string {
  const flat = value.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function label(node: RuleNode): string {
  return node.displayId ? `${node.displayId} ${node.title}` : node.title;
}

/** `epic` or `feature` on a v1 tree, which reads both as changes; the node type otherwise. */
function kindOf(node: RuleNode): string {
  return typeof node.level === "string" ? node.level : node.type;
}

function nodeStatus(node: RuleNode): string {
  return typeof node.status === "string" ? node.status : "pending";
}

interface Found {
  node: RuleNode;
  /** Ancestors, root first. */
  chain: RuleNode[];
  /** The siblings under the same parent (or root list), the node included. */
  siblings: RuleNode[];
}

function findNode(roots: RuleNode[], ref: string): Found | null {
  const walk = (nodes: RuleNode[], chain: RuleNode[]): Found | null => {
    for (const node of nodes) {
      if (node.id === ref || node.displayId === ref) return { node, chain, siblings: nodes };
      const inner = walk(node.children ?? [], [...chain, node]);
      if (inner) return inner;
    }
    return null;
  };
  return walk(roots, []);
}

/** Ids of `node` and everything below it, bounded: evidence reads a sample, not a census. */
function subtreeIds(node: RuleNode, limit = 200): string[] {
  const out: string[] = [];
  const visit = (n: RuleNode): void => {
    if (out.length >= limit) return;
    out.push(n.id);
    for (const child of n.children ?? []) visit(child);
  };
  visit(node);
  return out;
}

function gap(id: string, title: string, why: string, now: string, source: string): PacketSection {
  return {
    id,
    title,
    body: `Not available: ${why}`,
    provenance: { source, generatedAt: now },
    staleness: { state: "unknown", reason: why },
  };
}

function header(lens: string, target: PacketTarget): string {
  return `# Sidecar context packet: ${lens}${target.ref ? ` · ${target.ref}` : ""}\nBuilt by code from the repository's own records. No model wrote it.`;
}

function bullets(lines: string[], none: string): string {
  return lines.length > 0 ? lines.map((l) => `- ${l}`).join("\n") : none;
}

function prdSection(id: string, title: string, body: string, now: string): PacketSection {
  return { id, title, body, provenance: { source: PRD_SOURCE, generatedAt: now }, staleness: FRESH };
}

async function noPrd(lens: string, cap: number, target: PacketTarget, now: string, why: string): Promise<Packet> {
  return assemblePacket({ lens, cap, header: header(lens, target), sections: [gap("prd", "PRD", why, now, PRD_SOURCE)] });
}

// ── Evidence and zone sections (Explain) ─────────────────────────────

async function evidenceSections(sources: PacketSources, ids: string[], now: string): Promise<PacketSection[]> {
  const evidence = await sources.evidence(ids);
  const source = "git history, N-DX-Item trailers";
  if (!evidence) {
    return [
      gap("evidence", "Trailer-commit evidence", "no readable git history", now, source),
      gap("zones", "Sourcevision zones", "no commits to name the touched files", now, sources.sourcePaths.zones),
    ];
  }
  const commits = evidence.commits;
  const evidenceSection: PacketSection = {
    id: "evidence",
    title: "Trailer-commit evidence",
    body: bullets(
      commits.map((c) => `${c.hash.slice(0, 9)} ${c.timestamp.slice(0, 10)} ${oneLine(c.subject, 120)} (${c.files.length} file${c.files.length === 1 ? "" : "s"})`),
      "No commit names these items in an N-DX-Item trailer.",
    ),
    provenance: { source, generatedAt: now },
    staleness: FRESH,
  };

  const files = [...new Set(commits.flatMap((c) => c.files))].sort();
  const zones = files.length > 0 ? await sources.zones(files) : null;
  const zoneSource = sources.sourcePaths.zones;
  if (files.length === 0) {
    return [evidenceSection, gap("zones", "Sourcevision zones", "no touched files to place in a zone", now, zoneSource)];
  }
  if (!zones) {
    return [evidenceSection, gap("zones", "Sourcevision zones", "no sourcevision analysis (run `ndx analyze`)", now, zoneSource)];
  }
  // Compare instants, not strings: git's author dates carry the author's UTC
  // offset (`%aI`) while the analysis stamp is UTC, so text order is not time order.
  const newest = commits.reduce<string | null>(
    (max, c) => (max === null || Date.parse(c.timestamp) > Date.parse(max) ? c.timestamp : max),
    null,
  );
  const staleness: Staleness = newest !== null && Date.parse(zones.analyzedAt) < Date.parse(newest)
    ? { state: "stale", reason: `analysis ${zones.analyzedAt.slice(0, 10)} predates the newest evidence commit ${newest.slice(0, 10)}` }
    : FRESH;
  const lines = zones.zones.map(
    (z) => `${z.id} (${z.name}): ${z.matched} of ${files.length} touched files; cohesion ${z.cohesion}, coupling ${z.coupling}. ${oneLine(z.description, 160)}`,
  );
  if (zones.unzoned > 0) lines.push(`${zones.unzoned} touched file(s) are in no zone.`);
  return [
    evidenceSection,
    {
      id: "zones",
      title: "Sourcevision zones for the touched files",
      body: bullets(lines, "No zone holds the touched files."),
      provenance: { source: zoneSource, generatedAt: zones.analyzedAt },
      staleness,
    },
  ];
}

// ── Explain ──────────────────────────────────────────────────────────

type CriterionLabel = "met" | "not met" | "not verified";

/** Evidence lines for a capability: its latest check per requirement, then its changes. Rex records neither per criterion. */
function capabilityEvidence(node: RuleNode, report: ReturnType<typeof capabilityReport>): { lines: string[]; passed: boolean; failed: boolean } {
  const requirements = (Array.isArray(node.requirements) ? node.requirements : []) as Array<{ id: string; title?: string }>;
  const titles = new Map(requirements.map((r) => [r.id, r.title ?? r.id]));
  const latest = new Map<string, { requirementId: string; result: string; at: string; detail?: string; commit?: string }>();
  for (const c of (Array.isArray(node.checks) ? node.checks : []) as Array<{ requirementId: string; result: string; at: string; detail?: string; commit?: string }>) {
    if (!titles.has(c.requirementId)) continue;
    const held = latest.get(c.requirementId);
    if (!held || !(Date.parse(c.at) < Date.parse(held.at))) latest.set(c.requirementId, c);
  }
  const checks = [...latest.values()];
  const lines = [
    ...checks.map(
      (c) =>
        `check "${oneLine(titles.get(c.requirementId) ?? c.requirementId, 80)}": ${c.result} on ${c.at.slice(0, 10)}${c.commit ? ` at ${c.commit.slice(0, 9)}` : ""}${c.detail ? `, ${oneLine(c.detail, 80)}` : ""}`,
    ),
    ...report.changes.map(
      (c) => `change ${c.displayId ?? c.id} ${oneLine(c.title, 80)}: ${c.open ? "open" : c.applied ? `applied${c.appliedAt ? ` ${c.appliedAt.slice(0, 10)}` : ""}` : c.status}`,
    ),
  ];
  return {
    lines,
    passed: checks.some((c) => c.result === "pass") || report.changes.some((c) => c.applied),
    failed: checks.some((c) => c.result === "fail"),
  };
}

/**
 * The label every capability criterion carries. Rex derives status and health
 * for the capability, not per criterion, so each criterion reads the
 * capability's verdict and the packet says so: nothing here claims a
 * criterion was checked on its own.
 */
function capabilityLabel(status: string, health: string, evidence: { passed: boolean; failed: boolean }): { label: CriterionLabel; why: string } {
  if (status === "retired") return { label: "not verified", why: "the capability is retired" };
  if (health === "defective" || evidence.failed) return { label: "not met", why: "a check failed or an open fix change targets it" };
  if (status === "proposed") return { label: "not met", why: "no applied change has satisfied it yet" };
  if (status === "revised") return { label: "not met", why: "its spec changed since it was last met" };
  if (status === "changing") return { label: "not verified", why: "an open change is amending it" };
  return evidence.passed
    ? { label: "met", why: "its spec is unchanged since it was met" }
    : { label: "not verified", why: "no passing check or applied change is on record" };
}

function criteriaBody(node: RuleNode, report: ReturnType<typeof capabilityReport>): string {
  const criteria = (Array.isArray(node.criteria) ? node.criteria : []) as Array<{ id: string; text: string }>;
  if (criteria.length === 0) return "(this capability has no capability criteria)";
  const evidence = capabilityEvidence(node, report);
  const { label: verdict, why } = capabilityLabel(report.status.status, report.status.health, evidence);
  const shown = evidence.lines.slice(0, 3);
  const evidenceText = `${shown.length > 0 ? shown.join("; ") : "none on record"}${evidence.lines.length > shown.length ? `; ${evidence.lines.length - shown.length} more` : ""}`;
  return [
    "Rex derives status per capability, not per criterion: each criterion carries the capability's verdict.",
    ...criteria.map((c) => `- ${c.id} [${verdict}] ${c.text}\n  because ${why}. Evidence: ${evidenceText}`),
  ].join("\n");
}

function statusSection(report: ReturnType<typeof capabilityReport>, now: string): PacketSection {
  return prdSection(
    "status",
    "Derived status and health",
    `status ${report.status.status}, health ${report.status.health} (rex's derivation, not stored)`,
    now,
  );
}

function v2ConstraintSections(tree: V2Tree, node: RuleNode, now: string): { sections: PacketSection[]; ids: string[] } {
  const report = capabilityReport(tree, node.id, { status: "all", limit: 10 });
  const requirements = (Array.isArray(node.requirements) ? node.requirements : []) as Array<{ title?: string; id: string; description?: string }>;
  const appliesTo = node.appliesTo === "all" || node.appliesTo === undefined ? "all" : strings(node.appliesTo).join(", ") || "(none)";
  const sections: PacketSection[] = [
    prdSection(
      "constraint",
      "Constraint",
      [
        label(node),
        `Statement: ${text(node.statement) ?? "(none)"}`,
        `Applies to: ${appliesTo}`,
        "Requirements (standing, not done-when):",
        bullets(
          requirements.map((r) => `${oneLine(r.title ?? r.id, 120)}${text(r.description) ? `: ${oneLine(r.description!, 200)}` : ""}`),
          "(none)",
        ),
      ].join("\n"),
      now,
    ),
    statusSection(report, now),
    linkedChangesSection(report, "constraint", now),
  ];
  // Trailer commits name tasks, not product nodes: a constraint's evidence is in the changes that touch it.
  return { sections, ids: [node.id, ...linkedChangeIds(tree, report)] };
}

function v2CapabilitySections(tree: V2Tree, node: RuleNode, now: string): { sections: PacketSection[]; ids: string[] } {
  const report = capabilityReport(tree, node.id, { status: "all", limit: 10 });
  const sections: PacketSection[] = [
    prdSection("capability", "Capability", [label(node), `Statement: ${text(node.statement) ?? "(none)"}`].join("\n"), now),
    prdSection("criteria", "Capability criteria (standing requirements)", criteriaBody(node, report), now),
    statusSection(report, now),
    linkedChangesSection(report, "capability", now),
  ];
  return { sections, ids: linkedChangeIds(tree, report) };
}

/** The changes that amend or touch a capability or constraint, as rex's report lists them. */
function linkedChangesSection(report: ReturnType<typeof capabilityReport>, kind: "capability" | "constraint", now: string): PacketSection {
  return prdSection(
    "changes",
    "Linked changes",
    bullets(
      report.changes.map(
        (c) =>
          `${c.displayId ?? c.id} ${oneLine(c.title, 100)}: ${c.relation}, ${c.open ? "open" : c.applied ? `applied${c.appliedAt ? ` ${c.appliedAt.slice(0, 10)}` : ""}` : c.status}${c.release ? `, release ${c.release}` : ""}`,
      ),
      `No change amends or touches this ${kind}.`,
    ) + (report.changesPage.matched > report.changes.length ? `\n(${report.changesPage.matched - report.changes.length} more not listed)` : ""),
    now,
  );
}

/** Ids of each linked change and its tasks, bounded per change, for the evidence read. */
function linkedChangeIds(tree: V2Tree, report: ReturnType<typeof capabilityReport>): string[] {
  const index = indexTree(tree);
  return report.changes.flatMap((c) => {
    const change = index.resolve(c.id);
    return change ? subtreeIds(change, 50) : [c.id];
  });
}

function v1ItemSections(found: Found, now: string): { sections: PacketSection[]; ids: string[] } {
  const { node, chain } = found;
  const criteria = strings(node.acceptanceCriteria);
  const children = node.children ?? [];
  return {
    sections: [
      prdSection(
        "item",
        kindOf(node),
        [
          label(node),
          `Status: ${nodeStatus(node)}`,
          ...(text(node.description) ? [`Description: ${text(node.description)}`] : []),
          "Done when (acceptance criteria, not capability criteria):",
          bullets(criteria, "(none)"),
        ].join("\n"),
        now,
      ),
      prdSection("parents", "Parent chain", bullets(chain.map((p) => `${kindOf(p)} ${label(p)}`), "(top level)"), now),
      prdSection(
        "children",
        "Children",
        bullets(children.map((c) => `${kindOf(c)} ${oneLine(label(c), 100)}: ${nodeStatus(c)}`), "(none)"),
        now,
      ),
    ],
    ids: subtreeIds(node),
  };
}

/** A v1 tree has no product layer; say so where a capability's sections would be. */
function noProductLayer(now: string): PacketSection {
  return prdSection(
    "product-layer",
    "Product layer",
    [
      "There is no product layer on this tree: it is a v1 PRD, so it has no areas, capabilities or capability criteria.",
      "Explain from the PRD items and the sourcevision zones below. An item's acceptance criteria are its \"done when\", not capability criteria.",
    ].join("\n"),
    now,
  );
}

function areaSections(tree: V2Tree, found: Found, now: string): PacketSection[] {
  const { node } = found;
  return [
    prdSection("area", "Product area", [label(node), `Summary: ${text(node.summary) ?? "(none)"}`].join("\n"), now),
    prdSection("capabilities", "Capabilities in the area (derived status, health)", productSlice(tree, found), now),
  ];
}

async function zoneSections(sources: PacketSources, ref: string): Promise<PacketSection[] | null> {
  const zone = await sources.zone(ref);
  if (!zone) return null;
  const source = sources.sourcePaths.zones;
  return [
    {
      id: "zone",
      title: "Sourcevision zone",
      body: [
        `${zone.id} (${zone.name})`,
        `Cohesion ${zone.cohesion}, coupling ${zone.coupling}, ${zone.fileCount} file${zone.fileCount === 1 ? "" : "s"}.`,
        `Summary: ${oneLine(zone.description, 400) || "(none)"}`,
        "Entry points:",
        bullets(zone.entryPoints, "(none)"),
        "Insights:",
        bullets(zone.insights.map((i) => oneLine(i, 200)), "(none)"),
        `Files (${zone.files.length} of ${zone.fileCount}):`,
        bullets(zone.files, "(none)"),
      ].join("\n"),
      provenance: { source, generatedAt: zone.analyzedAt },
      staleness: FRESH,
    },
  ];
}

/**
 * Explain: what a product area, capability or zone is and where it stands. A
 * capability lists each capability criterion with its label and evidence; an
 * area carries its capabilities; a zone carries the analysis summary. On a v1
 * tree the packet says there is no product layer and explains an epic or
 * feature from the PRD and the zones.
 */
export async function buildExplainPacket(sources: PacketSources, target: PacketTarget, now: string): Promise<Packet> {
  const lens = "explain";
  const head = `${header(lens, target)}\n\n${EXPLAIN_INSTRUCTIONS}`;
  const done = (sections: PacketSection[]): Packet => assemblePacket({ lens, cap: EXPLAIN_CAP, header: head, sections });
  const refused = (why: string): Packet =>
    assemblePacket({ lens, cap: EXPLAIN_CAP, header: head, sections: [gap("prd", "Target", why, now, PRD_SOURCE)] });
  if (!target.ref) return refused("Explain needs a target: name a product area, capability or zone (an epic or feature on a v1 tree)");

  const prd = await sources.prd();
  const v1Note = prd?.layout === "v1" ? [noProductLayer(now)] : [];

  if (prd) {
    // Rex's index resolves aliases and skips deleted nodes, as get_capability does.
    const product = prd.layout === "v2" ? indexTree(prd.tree).resolve(target.ref) : undefined;
    if (product?.type === "area") return done(areaSections(prd.tree, { node: product, chain: [], siblings: [] }, now));
    if (product?.type === "capability") {
      const built = v2CapabilitySections(prd.tree, product, now);
      return done([...built.sections, ...(await evidenceSections(sources, built.ids, now))]);
    }
    if (product?.type === "constraint") {
      const built = v2ConstraintSections(prd.tree, product, now);
      return done([...built.sections, ...(await evidenceSections(sources, built.ids, now))]);
    }
    const found = findNode([...prd.tree.product, ...prd.tree.changes], target.ref);
    if (found) {
      const built = v1ItemSections(found, now);
      return done([...v1Note, ...built.sections, ...(await evidenceSections(sources, built.ids, now))]);
    }
  }

  const zone = await zoneSections(sources, target.ref);
  if (zone) return done([...v1Note, ...zone]);
  if (!prd) return refused("no readable PRD, and no zone by that name");
  return done([...v1Note, gap("prd", "Target", `"${target.ref}" names no product area, capability, zone, epic or feature`, now, PRD_SOURCE)]);
}

// ── Describe ─────────────────────────────────────────────────────────

const PREVIEW_HEADINGS_MAX = 25;

/** What the brief preview says about itself without the brief: its size and its headings. */
function previewDigest(brief: string): string {
  const lines = brief.split("\n");
  const headings = lines.filter((l) => /^#{1,3}\s/.test(l)).slice(0, PREVIEW_HEADINGS_MAX);
  return [`${brief.length} characters, ${lines.length} lines.`, "Headings:", bullets(headings, "(no headings)")].join("\n");
}

const DESCRIBE_CHILDREN_MAX = 15;
export const MISSING_DONE_WHEN_NOTE =
  "A task whose done-when reads (none stated) has no checks: propose done-when for it as text in your reply, as for a vague check.";

/** `node`'s done-when as unchecked boxes, each line prefixed by `indent`. */
function doneWhenChecks(node: RuleNode, indent: string): string {
  const checks = strings(node.acceptanceCriteria).map((c) => `${indent}- [ ] ${c}`);
  return checks.length > 0 ? checks.join("\n") : `${indent}(none stated)`;
}

/**
 * A change's tasks (a task's subtasks), each with its status and done-when, so
 * Describe on a change can tighten the tasks that lack criteria. Bounded: past
 * the first few the section names how many it left out.
 */
function childrenSections(node: RuleNode, now: string): PacketSection[] {
  const children = node.children ?? [];
  if (children.length === 0) return [];
  const shown = children.slice(0, DESCRIBE_CHILDREN_MAX).map((c) =>
    [`- ${kindOf(c)} ${oneLine(label(c), 120)}: ${nodeStatus(c)}`, "  Done when:", doneWhenChecks(c, "  ")].join("\n"),
  );
  const rest = children.length - shown.length;
  const more = rest > 0 ? [`… ${rest} more not shown`] : [];
  // The lens instructions cover vague checks; a task with none needs its own ask.
  const unchecked = children.some((c) => strings(c.acceptanceCriteria).length === 0)
    ? [MISSING_DONE_WHEN_NOTE]
    : [];
  const [id, title] = node.type === "change" ? ["tasks", "Tasks"] : ["subtasks", "Subtasks"];
  return [prdSection(id, title, [...shown, ...more, ...unchecked].join("\n"), now)];
}

/** Describe: the task as it will run: text, done-when, settings, what blocks it and how it has gone. */
export async function buildDescribePacket(
  sources: PacketSources,
  target: PacketTarget,
  now: string,
  signal?: AbortSignal,
): Promise<Packet> {
  const lens = "describe";
  const head = `${header(lens, target)}\n\n${DESCRIBE_INSTRUCTIONS}`;
  const refused = (why: string): Packet =>
    assemblePacket({ lens, cap: DESCRIBE_CAP, header: head, sections: [gap("prd", "PRD", why, now, PRD_SOURCE)] });
  const prd = await sources.prd();
  if (!prd) return refused("no readable PRD");
  const found = target.ref ? findNode(prd.tree.changes, target.ref) : null;
  if (!found) return refused(target.ref ? `"${target.ref}" names no task` : "Describe needs a task");
  const { node, chain } = found;
  const isChange = node.type === "change";

  const sections: PacketSection[] = [
    prdSection(
      isChange ? "change" : "task",
      isChange ? "Change" : "Task",
      [
        label(node),
        `Status: ${nodeStatus(node)}${text(node.priority) ? ` · priority ${text(node.priority)}` : ""}`,
        `Description: ${text(node.description) ?? text(node.intent) ?? "(none)"}`,
        "Done when (checks):",
        doneWhenChecks(node, ""),
      ].join("\n"),
      now,
    ),
    ...childrenSections(node, now),
    await likelyFilesSection(sources, node, now),
    prdSection("parents", "Parent chain", bullets(chain.map((p) => `${kindOf(p)} ${label(p)} (${nodeStatus(p)})`), "(top level)"), now),
    prdSection("blockers", "Blockers and dependencies", blockersBody(prd, node), now),
  ];

  // Both reads spawn `ndx`: start them together, and let `signal` stop both.
  const [resolved, brief] = await Promise.all([sources.resolve(node.id, signal), sources.preview(node.id, signal)]);
  sections.push(
    resolved
      ? tierSection(node, resolved, now)
      : gap("tier", "Tier", "the resolve command did not answer", now, "ndx work --resolve"),
    resolved
      ? {
          id: "settings",
          title: "Run settings (ndx work --resolve)",
          body: [
            bullets(resolved.settings.map((s) => `${s.key} = ${JSON.stringify(s.value)} (from ${s.source})`), "(none resolved)"),
            "Refusals:",
            bullets(resolved.refusals.map((r) => `${r.code}: ${oneLine(r.message)}`), "none"),
            ...(resolved.warnings.length > 0 ? ["Warnings:", bullets(resolved.warnings.map((w) => `${w.code}: ${oneLine(w.message)}`), "")] : []),
          ].join("\n"),
          provenance: { source: "ndx work --resolve", generatedAt: now },
          staleness: FRESH,
        }
      : gap("settings", "Run settings (ndx work --resolve)", "the resolve command did not answer", now, "ndx work --resolve"),
  );

  sections.push(
    brief !== null
      ? { id: "brief", title: "Brief preview digest", body: previewDigest(brief), provenance: { source: "ndx work --dry-run", generatedAt: now }, staleness: FRESH }
      : gap("brief", "Brief preview digest", "the dry run did not answer", now, "ndx work --dry-run"),
  );

  const runs = await sources.runs(node.id);
  const runSource = sources.sourcePaths.runs;
  sections.push(
    runs
      ? {
          id: "runs",
          title: "Prior runs",
          body: priorRunsBody(runs),
          provenance: { source: runSource, generatedAt: now },
          staleness: FRESH,
        }
      : gap("runs", "Prior runs", "the run records could not be read", now, runSource),
  );

  return assemblePacket({ lens, cap: DESCRIBE_CAP, header: head, sections });
}

/**
 * The task's newest runs in every worktree, each naming its worktree; where a
 * read stopped at the run-file cap, it says the rest went unread rather than
 * that none exist. The cap keeps the most recently written files, ordered by
 * when each file was last written rather than when its run started, so an
 * unread run is not necessarily an older one.
 */
function priorRunsBody(read: RunsRead): string {
  const where = read.truncated.join(", ");
  const none = read.truncated.length > 0
    ? `No run of this task is among the ${read.perDirLimit} most recently written run files read in ${where}; the rest were not read, so a run of this task may be among them.`
    : "No run of this task is recorded in any worktree.";
  const list = bullets(
    read.runs.slice(0, 10).map((r) =>
      `${r.id.slice(0, 8)} ${r.startedAt.slice(0, 16)} ${r.status}${r.worktree ? ` (worktree ${r.worktree.name}${r.worktree.own ? ", this session's" : ""})` : ""}`,
    ),
    none,
  );
  return read.runs.length > 0 && read.truncated.length > 0
    ? `${list}\nOnly the ${read.perDirLimit} most recently written run files in ${where} were read; a run of this task among the rest is not listed.`
    : list;
}

const LIKELY_FILES_MAX = 12;
const PATH_IN_TEXT = /(?:[\w.-]+\/)+[\w.-]+\.\w{1,5}\b/g;

/** Files the task names in its own text, then files earlier commits on it touched. */
async function likelyFilesSection(sources: PacketSources, node: RuleNode, now: string): Promise<PacketSection> {
  const prose = [text(node.description), text(node.intent), ...strings(node.acceptanceCriteria)].filter(Boolean).join("\n");
  const named = [...new Set(prose.match(PATH_IN_TEXT) ?? [])];
  const evidence = await sources.evidence([node.id]);
  const touched = evidence ? evidence.commits.flatMap((c) => c.files) : [];
  const files = [...new Set([...named, ...touched])].slice(0, LIKELY_FILES_MAX);
  return {
    id: "files",
    title: "Likely files",
    body: [
      bullets(files, "None named in the task, and no earlier commit names it."),
      ...(evidence ? [] : ["Git history was not readable, so earlier commits are not counted."]),
    ].join("\n"),
    provenance: { source: `task text, ${PRD_SOURCE}; git history, N-DX-Item trailers`, generatedAt: now },
    staleness: evidence ? FRESH : { state: "unknown", reason: "git history not readable" },
  };
}

/** The tier saved on the task, with the reason the PRD and `--resolve` give for it. */
function tierSection(node: RuleNode, resolved: ResolveRead, now: string): PacketSection {
  const model = resolved.settings.find((s) => s.key === "model");
  const reasons = [
    text(node.loeRationale) ? `effort rationale: ${oneLine(text(node.loeRationale)!)}` : null,
    typeof node.loe === "number" ? `estimated effort ${node.loe}${text(node.loeConfidence) ? ` (${text(node.loeConfidence)} confidence)` : ""}` : null,
    model ? `model ${JSON.stringify(model.value)} comes from ${model.source}` : null,
  ].filter((r): r is string => r !== null);
  return {
    id: "tier",
    title: "Tier",
    body: [`Tier: ${resolved.savedTier ?? "none saved on the task"}`, "Reason:", bullets(reasons, "none recorded")].join("\n"),
    provenance: { source: `${PRD_SOURCE}; ndx work --resolve`, generatedAt: now },
    staleness: FRESH,
  };
}

function blockersBody(prd: PrdRead, node: RuleNode): string {
  const all = [...prd.tree.product, ...prd.tree.changes];
  const describe = (ref: string): string => {
    const hit = findNode(all, ref);
    return hit ? `${label(hit.node)}: ${nodeStatus(hit.node)}` : `${ref}: not found`;
  };
  const blockedBy = strings(node.blockedBy).map(describe);
  const dependsOn = strings(node.dependsOn).map(describe);
  return [
    "Blocked by:",
    bullets(blockedBy, "nothing"),
    ...(dependsOn.length > 0 ? ["Depends on:", bullets(dependsOn, "")] : []),
  ].join("\n");
}

// ── Diagnose run ─────────────────────────────────────────────────────

/** The broker card each classifier action kind goes through; the instructions say the same. */
const ACTION_CARDS: Readonly<Record<string, string>> = {
  "close-verified": "propose_prd_change (change-set card)",
  "follow-up-run": "propose_prd_change (change-set card)",
  "split-task": "propose_prd_change (change-set card)",
  "tighten-done-when": "propose_prd_change (change-set card)",
  "add-prd-item": "propose_prd_change (change-set card)",
  "re-run": "start_work (work card)",
  fresh: "start_work with fresh: true (work card)",
  "raise-tier": "start_work with a higher-tier model (work card)",
  "verify-on-main": "run_command (command card)",
  "release-claim": "run_command (command card)",
  "clean-tree": "run_command (command card)",
};

function verdictBody(diagnosis: RunVerdictRead, settings: RunSettingsRead): string {
  const { n, of } = diagnosis.attempt;
  return [
    `Class: ${diagnosis.class}`,
    `Summary: ${oneLine(diagnosis.summary, 400)}`,
    n >= of ? `Attempt ${n} of ${of}: next is a fix or a split. Do not offer a re-run or --fresh.` : `Attempt ${n} of ${of}`,
    "Evidence:",
    bullets(diagnosis.evidence.map((e) => oneLine(e, 300)), "(none recorded)"),
    "Ranked next actions (the classifier's order):",
    diagnosis.actions.length > 0
      ? diagnosis.actions
          .map((a, i) => `${i + 1}. [${a.kind}] ${oneLine(a.label, 200)} → ${ACTION_CARDS[a.kind] ?? "no card: name it for the operator"}`)
          .join("\n")
      : "(none ranked)",
    ...(Object.keys(settings).length > 0
      ? [`The failed run's settings. Pass them as the options of start_work for a re-run or --fresh: ${JSON.stringify(settings)}`]
      : []),
  ].join("\n");
}

/** Why a run carries no verdict, as far as its status and liveness say. */
function noVerdictReason(run: TaskRunRead["run"], liveness: RunLivenessRead | null): string {
  if (run.status === "completed") return "it completed, and hench classifies only runs that did not";
  if (run.status === "running") {
    if (liveness?.liveness === "orphaned") return "its record says running, but its process is gone";
    return liveness && liveness.liveness !== "live"
      ? `it is recorded as running and its process could not be confirmed gone (${oneLine(liveness.reason, 200)})`
      : "it is still running";
  }
  return "it ended without one, most likely before hench classified runs";
}

/** What the verdict section says first about a run recorded as running whose process is gone. */
function orphanNote(runId: string, liveness: RunLivenessRead): string {
  return `Run ${runId} is recorded as running, but its process is gone: ${oneLine(liveness.reason, 300)} Ending it from Live records the end; hench classifies it as that end would record it.`;
}

/** Where the run was made: its worktree, and whether it is the session's own. */
function worktreeLine(worktree: TaskRunRead["worktree"]): string[] {
  if (!worktree) return [];
  const branch = worktree.branch ? ` on ${worktree.branch}` : "";
  return [`Worktree: ${worktree.name}${branch} (${worktree.path})${worktree.own ? ", this session's" : ", not this session's"}`];
}

function gateBody(gate: RunGateRead): string {
  const verdict = !gate.ran ? "did not run" : gate.passed ? "passed" : "failed";
  return [
    `Gate: ${verdict}${gate.note ? ` (${oneLine(gate.note, 200)})` : ""}`,
    ...(gate.command ? [`Command: ${oneLine(gate.command, 300)}`] : []),
    ...(gate.text !== null
      ? [
          `Recorded ${gate.textKind}${
            gate.cutChars === 0
              ? ""
              : gate.textKind === "failure digest"
                ? `, first ${gate.text.length} characters (${gate.cutChars} cut from the end)`
                : `, last ${gate.text.length} characters (${gate.cutChars} cut from the front)`
          }:`,
          gate.text,
        ]
      : [gate.passed ? "Nothing failed." : "The run recorded no gate output."]),
  ].join("\n");
}

function reviewBody(review: RunReviewRead): string {
  return [
    `${review.unrepaired.length} of ${review.total} finding${review.total === 1 ? "" : "s"} unrepaired.`,
    ...(review.summary ? [`Reviewer's summary: ${oneLine(review.summary, 400)}`] : []),
    bullets(
      review.unrepaired.map(
        (f) => `[${f.verdict}${f.severity ? ` · ${f.severity}` : ""} · action ${f.action}] ${oneLine(f.title, 200)}${f.location ? ` (${f.location})` : ""}`,
      ),
      "No must-fix finding is unrepaired and no finding's action failed.",
    ),
  ].join("\n");
}

/**
 * Diagnose run: why the attached task's newest run did not complete, from
 * hench's run classifier (`RunRecord.diagnosis`, `hench runs diagnose`), with
 * the gate's failure text, the review's unrepaired findings and the run's
 * last events.
 *
 * Knowledge packets omit error text (PK4). This one deliberately carries the
 * gate text, the start of the failure digest (or the end of the output tail),
 * capped: the diagnosis is about that error, and the text is local,
 * redacted, and goes only to the vendor the project is configured with. See
 * docs/architecture/web-server.md, "Sidecar Diagnose run packet".
 */
export async function buildDiagnoseRunPacket(
  sources: PacketSources,
  target: PacketTarget,
  now: string,
  signal?: AbortSignal,
): Promise<Packet> {
  const lens = "diagnose-run";
  const head = `${header(lens, target)}\n\n${DIAGNOSE_RUN_INSTRUCTIONS}`;
  const done = (sections: PacketSection[]): Packet => assemblePacket({ lens, cap: DIAGNOSE_RUN_CAP, header: head, sections });
  if (!target.ref) return done([gap("task", "Task", "Diagnose run needs a task to diagnose", now, PRD_SOURCE)]);

  // The PRD resolves a display id to the task's id; without one, the ref is taken as the id runs record.
  const prd = await sources.prd();
  const found = prd ? findNode(prd.tree.changes, target.ref) : null;
  if (prd && !found) return done([gap("task", "Task", `"${target.ref}" names no task`, now, PRD_SOURCE)]);
  const taskId = found?.node.id ?? target.ref;
  const sections: PacketSection[] = found
    ? [prdSection("task", "Task", `${label(found.node)}\nStatus: ${nodeStatus(found.node)}`, now)]
    : [gap("task", "Task", "no readable PRD; runs are read for the id as given", now, PRD_SOURCE)];

  const read = await sources.taskRun(taskId);
  const runsSource = sources.sourcePaths.runs;
  if (!read) {
    return done([
      ...sections,
      gap("verdict", "Run verdict", "no run of this task is recorded in any worktree of this repository, so there is nothing to diagnose. Once a run has ended, `hench runs diagnose <run-id>` classifies it", now, runsSource),
    ]);
  }

  const { run } = read;
  const at = run.finishedAt ?? run.startedAt;
  const runSection = (id: string, title: string, body: string, source = run.path): PacketSection => ({
    id,
    title,
    body,
    provenance: { source, generatedAt: at },
    staleness: FRESH,
  });
  // A run from a hench that predates the classifier records no verdict, and `hench runs
  // diagnose` prints one without writing it. Ask for it once the run has ended, in the
  // worktree that holds it. A record left running by a process that died (Live's verdict,
  // `orphaned`) has ended too; a completed run, or a running one whose process may be
  // alive, is never classified.
  const diagnoseCommand = `hench runs diagnose ${run.id} --format=json`;
  const orphaned = run.status === "running" && read.liveness?.liveness === "orphaned";
  const classifiable = run.status !== "completed" && (run.status !== "running" || orphaned);
  const spawned = !read.diagnosis && classifiable ? await sources.diagnose(run.id, read.dir, signal) : null;
  const diagnosis = read.diagnosis ?? spawned;
  const note = orphaned && read.liveness ? `${orphanNote(run.id, read.liveness)}\n` : "";
  sections.push(
    runSection(
      "run",
      "Newest run",
      [
        `Run ${run.id}: ${run.status}`,
        ...worktreeLine(read.worktree),
        `Started ${run.startedAt}${run.finishedAt ? `, finished ${run.finishedAt}` : ""}`,
        ...(read.liveness ? [`Process: ${read.liveness.liveness} (${oneLine(read.liveness.reason, 300)})`] : []),
        ...(run.error ? [`Error: ${oneLine(run.error, 300)}`] : []),
      ].join("\n"),
    ),
    diagnosis
      ? runSection(
          "verdict",
          "Run verdict (the run classifier)",
          `${note}${verdictBody(diagnosis, read.settings)}`,
          read.diagnosis ? `${run.path} (diagnosis)` : `\`${diagnoseCommand}\``,
        )
      : gap(
          "verdict",
          "Run verdict",
          `${note}run ${run.id} has no recorded verdict: ${noVerdictReason(run, read.liveness)}. ${
            classifiable ? `Running \`${diagnoseCommand}\` failed or timed out` : `\`hench runs diagnose ${run.id}\` classifies it once it has ended`
          }`,
          now,
          run.path,
        ),
    read.gate
      ? runSection("gate", "Test gate", gateBody(read.gate), `${run.path} (testGate)`)
      : gap("gate", "Test gate", "the run recorded no test gate", now, run.path),
    read.review
      ? runSection("review", "Review findings (must-fix and unrepaired)", reviewBody(read.review), read.review.path)
      : gap("review", "Review findings", "the run has no readable review report", now, run.path),
  );
  const events = read.events;
  if (!events) {
    sections.push(gap("events", "Last events", "the run recorded no event stream", now, run.path));
  } else {
    sections.push({
      id: "events",
      title: "Last events",
      body: bullets(
        events.last.map((e) => `${e.at} ${e.kind}: ${oneLine(e.summary, 200)}${e.detail ? ` (${oneLine(e.detail, 120)})` : ""}`),
        "The stream holds no events.",
      ),
      provenance: { source: events.path, generatedAt: events.last.at(-1)?.at || at },
      staleness: FRESH,
    });
  }
  return done(sections);
}

// ── Guide ────────────────────────────────────────────────────────────

const PLAN_QUEUE_COMMAND = "ndx work --plan-queue --format=json";

/**
 * Guide: the queue planner's plan (lanes with their commands and reasons, what
 * it left out and why, active runs against the limit), as hench's planner
 * printed it. The lens's target is the whole ready list, so no ref is needed.
 */
export async function buildGuidePacket(
  sources: PacketSources,
  target: PacketTarget,
  now: string,
  signal?: AbortSignal,
): Promise<Packet> {
  const lens = "guide";
  const head = `${header(lens, target)}\n\n${GUIDE_INSTRUCTIONS}`;
  const source = `\`${PLAN_QUEUE_COMMAND}\``;
  const done = (sections: PacketSection[]): Packet => assemblePacket({ lens, cap: GUIDE_CAP, header: head, sections });
  const plan = await sources.queuePlan(signal);
  if (!plan) return done([gap("plan", "Queue plan", `the planner did not answer. Run \`${PLAN_QUEUE_COMMAND}\` to see why`, now, source)]);

  const section = (id: string, title: string, body: string): PacketSection => ({
    id,
    title,
    body,
    provenance: { source, generatedAt: now },
    staleness: FRESH,
  });
  const sections = [
    section("summary", "Plan summary", `${oneLine(plan.summary, 300)}\nActive runs: ${plan.activeRuns} of ${plan.runLimit}`),
  ];
  if (plan.lanes.length === 0 && plan.excluded.length === 0) {
    sections.push(section("ready", "Ready list", "The ready list is empty: no task is ready to run, so there is no track to plan and no run-plan card to raise."));
    return done(sections);
  }
  sections.push(
    section(
      "lanes",
      "Tracks",
      plan.lanes.length === 0
        ? "No track: every ready task was left out. There is nothing to start, so raise no run-plan card."
        : plan.lanes
            .map((lane, i) =>
              [
                `Track ${i + 1} (change ${lane.changeId}): ${lane.command}`,
                ...(laneWorktreeNote(lane) ? [`  ${laneWorktreeNote(lane)}`] : []),
                ...lane.tasks.map((t) => `  - ${t.id} ${oneLine(t.title, 120)}: ${oneLine(t.reason, 200)}`),
              ].join("\n"),
            )
            .join("\n"),
    ),
    section("excluded", "Left out of every track", bullets(plan.excluded.map((t) => `${t.id} ${oneLine(t.title, 120)}: ${oneLine(t.reason, 200)}`), "No ready task was left out.")),
  );
  return done(sections);
}

// ── Plan ─────────────────────────────────────────────────────────────

const RECENT_CHANGES = 8;

/** Plan: the product-map slice (v2) or epic subtree (v1) around the target, what awaits placement, what changed lately, what to dedupe against. */
export async function buildPlanPacket(sources: PacketSources, target: PacketTarget, now: string): Promise<Packet> {
  const lens = "plan";
  const prd = await sources.prd();
  if (!prd) return noPrd(lens, PLAN_CAP, target, now, "no readable PRD");
  const all = [...prd.tree.product, ...prd.tree.changes];
  const found = target.ref ? findNode(all, target.ref) : null;
  if (target.ref && !found) return noPrd(lens, PLAN_CAP, target, now, `"${target.ref}" names no item`);

  const sections: PacketSection[] = [];
  if (prd.layout === "v2") {
    sections.push(prdSection("slice", "Product map around the target", productSlice(prd.tree, found), now));
  } else {
    const epic = found ? (found.chain[0] ?? found.node) : null;
    sections.push(prdSection("slice", "Epic subtree around the target", epic ? subtreeLines(epic, 0, 3).join("\n") : "(no target: see the sibling titles)", now));
  }

  const changes = flattenChanges(prd.tree.changes);
  const placement = changes.filter((c) => c.needsPlacement === true);
  sections.push(
    prdSection(
      "inbox",
      "Inbox and items needing placement",
      bullets(placement.map((c) => `${label(c)} (${nodeStatus(c)})`), "Nothing awaits placement."),
      now,
    ),
    prdSection(
      "recent",
      "Recent changes",
      bullets(
        changes
          .filter((c) => c.type === "change" && (isAppliedChange(c) || nodeStatus(c) === "completed"))
          .sort((a, b) => doneAt(b).localeCompare(doneAt(a)) || a.id.localeCompare(b.id))
          .slice(0, RECENT_CHANGES)
          .map((c) => `${label(c)} (${doneAt(c).slice(0, 10) || "undated"})`),
        "No change has been applied or completed.",
      ),
      now,
    ),
    prdSection(
      "siblings",
      "Sibling titles (dedupe against these)",
      bullets((found ? found.siblings : prd.layout === "v2" ? prd.tree.product : prd.tree.changes).map((s) => label(s)), "(none)"),
      now,
    ),
  );
  return assemblePacket({ lens, cap: PLAN_CAP, header: header(lens, target), sections });
}

function doneAt(node: RuleNode): string {
  return text(node.appliedAt) ?? text(node.completedAt) ?? "";
}

function flattenChanges(roots: RuleNode[]): RuleNode[] {
  const out: RuleNode[] = [];
  const visit = (n: RuleNode): void => {
    out.push(n);
    for (const child of n.children ?? []) visit(child);
  };
  roots.forEach(visit);
  return out;
}

function subtreeLines(node: RuleNode, depth: number, maxDepth: number): string[] {
  const own = `${"  ".repeat(depth)}- ${kindOf(node)} ${oneLine(label(node), 100)} (${nodeStatus(node)})`;
  if (depth >= maxDepth) return [own];
  return [own, ...(node.children ?? []).flatMap((c) => subtreeLines(c, depth + 1, maxDepth))];
}

/** The target's area with its capabilities and their derived status; every area when nothing is targeted. */
function productSlice(tree: V2Tree, found: Found | null): string {
  const report = productReport(tree);
  const areaOf = found ? [...found.chain, found.node].find((n) => n.type === "area") : undefined;
  const areas = areaOf ? report.filter((a) => a.id === areaOf.id) : report;
  const lines: string[] = [];
  const visit = (row: (typeof report)[number], depth: number): void => {
    const state = row.status ? ` (${row.status}, ${row.health})` : "";
    lines.push(`${"  ".repeat(depth)}- ${row.type} ${oneLine(row.displayId ? `${row.displayId} ${row.title}` : row.title, 100)}${state}`);
    for (const child of row.children ?? []) visit(child, depth + 1);
  };
  areas.forEach((a) => visit(a, 0));
  return lines.length > 0 ? lines.join("\n") : "(the product layer is empty)";
}
