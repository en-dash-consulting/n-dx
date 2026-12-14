/**
 * `rex change place <change>`, `rex change apply <change>` and
 * `rex change inbox`: the change layer of a v2 PRD.
 *
 * `inbox` lists every open change awaiting placement with its age and top-5
 * shortlist (`core/change-inbox.ts`); on a v1 PRD it says so and exits 0.
 *
 * `place` without `--target` prints the placement rules' shortlist; with it,
 * records the placement (`core/change-place.ts`); with `--propose`, records a
 * new capability or constraint under an area when nothing on the map fits. An amendment's capability
 * criteria are edited with `--capability-criterion`, never `--criterion`,
 * which is a work item's acceptance criteria. `apply` applies the change's
 * amendments to the product layer as a steward (`core/apply-amendments.ts`).
 */

import { ApplyAmendmentsError, NOTHING_TO_MODIFY } from "../../core/apply-amendments.js";
import { applyAmendmentsWithHome } from "../../core/generated-home.js";
import { listInbox, type InboxRow } from "../../core/change-inbox.js";
import { ChangePlacementError, recordPlacement, recordProposal, suggestPlacement } from "../../core/change-place.js";
import { indexTree, type RuleNode } from "../../schema/v2-rules.js";
import { ADDED_NODE_TYPES, type AddedNodeType, type Criterion } from "../../schema/v2.js";
import { resolveRexPaths, resolveStore } from "../../store/index.js";
import { loadPrdModel, prdLayout } from "../../store/prd-model-reader.js";
import { withPrdModelTransaction } from "../../store/prd-model-transaction.js";
import { CLIError } from "../errors.js";
import { result, warn } from "../output.js";
import {
  CAPABILITY_CRITERION_FLAG,
  REMOVE_CAPABILITY_CRITERION_FLAG,
  capabilityCriteriaDelta,
  formatPlacementSuggestion,
  nodeLabel,
  parseCapabilityCriteria,
  parseRemovedCapabilityCriteria,
  pendingPlacementWarnings,
  requireV2,
} from "./v2-cli.js";

export const CHANGE_SUBCOMMANDS = ["place", "apply", "inbox"] as const;

const RELATIONS = new Set(["touches", "amends"]);

export async function cmdChange(
  dir: string,
  sub: string | undefined,
  ref: string | undefined,
  flags: Record<string, string>,
  multiFlags: Record<string, string[]> = {},
): Promise<void> {
  if (sub !== "place" && sub !== "apply" && sub !== "inbox") {
    throw new CLIError(
      sub ? `Unknown change subcommand: ${sub}` : "Missing change subcommand.",
      `Usage: rex change <${CHANGE_SUBCOMMANDS.join("|")}> <change> … (see 'rex change --help')`,
    );
  }
  const rexDir = resolveRexPaths(dir).rexDir;
  if (sub === "inbox") return inboxChanges(rexDir, ref, flags);
  await requireV2(rexDir, `change ${sub}`);
  if (!ref) throw new CLIError("Missing the change id.", `Usage: rex change ${sub} <change> [options] [dir]`);
  return sub === "place" ? placeChange(rexDir, ref, flags, multiFlags) : applyChange(rexDir, ref, flags);
}

const INBOX_NOT_APPLICABLE =
  "Not applicable: this PRD uses the v1 layout (.rex/prd_tree/), which has no Inbox of changes awaiting placement.";

/** `rex change inbox`: every open change held for placement, oldest first. A v1 tree answers plainly, exit 0. */
async function inboxChanges(rexDir: string, ref: string | undefined, flags: Record<string, string>): Promise<void> {
  if (ref) throw new CLIError(`rex change inbox takes no change id (got ${ref}).`, "Usage: rex change inbox [--format=json] [dir]");
  const json = flags.format === "json";
  if ((await prdLayout(rexDir)) !== "v2") {
    return result(json ? JSON.stringify({ applicable: false, layout: "v1", message: INBOX_NOT_APPLICABLE }, null, 2) : INBOX_NOT_APPLICABLE);
  }
  const { tree } = await loadPrdModel(rexDir);
  const { rows } = listInbox(tree, new Date());
  if (json) return result(JSON.stringify({ applicable: true, layout: "v2", count: rows.length, changes: rows }, null, 2));
  if (!rows.length) return result("The Inbox is empty: no open change is awaiting placement.");
  const index = indexTree(tree);
  const label = (id: string) => {
    const node = index.resolve(id);
    return node ? `${nodeLabel(node)} ${node.title}` : id;
  };
  result([`${rows.length} change${rows.length === 1 ? "" : "s"} awaiting placement:`, ...rows.flatMap((r) => inboxLines(r, label))].join("\n"));
}

function inboxLines(row: InboxRow, label: (id: string) => string): string[] {
  const age = row.ageDays === undefined ? "age unknown" : `${row.ageDays}d old`;
  return [
    "",
    `${row.displayId ?? row.id}  ${row.title}  (${age})`,
    ...(row.intent ? [`  Intent: ${row.intent}`] : []),
    ...(row.shortlist.length
      ? [
          `  Shortlist (${row.relation}${row.tied ? ", top two tied" : ""}):`,
          ...row.shortlist.map((c, i) => `    ${i + 1}. ${label(c.target)}  score ${c.score} (${c.strength})${c.reasons.length ? `: ${c.reasons.join("; ")}` : ""}`),
        ]
      : ["  Shortlist: no capability or constraint matched."]),
  ];
}

async function placeChange(rexDir: string, ref: string, flags: Record<string, string>, multiFlags: Record<string, string[]>): Promise<void> {
  if (multiFlags.criterion?.length || flags.criterion !== undefined) {
    throw new CLIError(
      "--criterion sets a work item's acceptance criteria, which placement does not edit.",
      `An amendment edits its target's capability criteria with --${CAPABILITY_CRITERION_FLAG}="<id>: <text>" and --${REMOVE_CAPABILITY_CRITERION_FLAG}=<id>.`,
    );
  }
  if (flags.propose !== undefined) return proposeChange(rexDir, ref, flags, multiFlags);
  const relation = flags.relation;
  if (relation !== undefined && !RELATIONS.has(relation)) throw new CLIError(`Invalid --relation "${relation}".`, "Use touches or amends.");
  const set = parseCapabilityCriteria(multiFlags[CAPABILITY_CRITERION_FLAG]);
  const remove = parseRemovedCapabilityCriteria(multiFlags[REMOVE_CAPABILITY_CRITERION_FLAG]);
  const content = flags.proposed !== undefined || set.length > 0 || remove.length > 0;
  const target = flags.target;

  if (target === undefined) {
    if (relation !== undefined || flags.summary !== undefined || content) {
      throw new CLIError("--relation, --summary, --proposed and capability criteria record a placement: pass --target with them.", "Leave them all out to see the shortlist.");
    }
    const { tree } = await loadPrdModel(rexDir);
    const suggestion = suggestPlacement(tree, ref);
    if (flags.format === "json") return result(JSON.stringify(suggestion, null, 2));
    const index = indexTree(tree);
    const change = index.resolve(suggestion.change)!;
    return result([`${nodeLabel(change)} ${change.title}`, ...formatPlacementSuggestion(suggestion, nodeLabel(change), index.resolve)].join("\n"));
  }
  if (content && relation !== "amends") {
    throw new CLIError("--proposed and capability criteria describe an amendment: pass --relation=amends with them.");
  }

  let now!: Date;
  const { result: placed } = await withPrdModelTransaction(rexDir, (model) => {
    now = new Date();
    const node = indexTree(model.tree).resolve(target) as (RuleNode & { criteria?: Criterion[] }) | undefined;
    const criteria = capabilityCriteriaDelta(node?.criteria ?? [], set, remove);
    const out = placeOrExplain(() =>
      recordPlacement(
        model.tree,
        ref,
        {
          target,
          ...(relation ? { relation: relation as "touches" | "amends" } : {}),
          ...(flags.summary !== undefined ? { summary: flags.summary } : {}),
          ...(flags.proposed !== undefined ? { proposed: flags.proposed } : {}),
          ...(criteria ? { criteria } : {}),
        },
        now,
      ),
    );
    const index = indexTree(out.tree);
    return { tree: out.tree, result: { ...out, changeNode: index.resolve(out.change)!, targetNode: index.resolve(out.placement.target)! } };
  });

  const store = await resolveStore(rexDir);
  await store.appendLog({
    timestamp: now.toISOString(),
    event: "change_placed",
    itemId: placed.change,
    detail: `${placed.placement.relation} ${placed.placement.target}`,
  });
  const warnings = pendingPlacementWarnings(placed.pending, placed.blockedBy);
  if (flags.format === "json") {
    return result(JSON.stringify({ change: placed.change, ...placed.placement, ...(warnings.length ? { warnings } : {}) }, null, 2));
  }
  result(`Placed ${nodeLabel(placed.changeNode)} ${placed.changeNode.title}: ${placed.placement.relation} ${describe(placed.targetNode)}`);
  for (const w of warnings) warn(w);
}

/** `--propose`: a new capability or constraint under an area, as an `added` amendment on the change. */
async function proposeChange(rexDir: string, ref: string, flags: Record<string, string>, multiFlags: Record<string, string[]>): Promise<void> {
  if (flags.target !== undefined || flags.relation !== undefined) {
    throw new CLIError(
      "--propose records a new capability or constraint; --target and --relation place the change on an existing one.",
      "Pass --propose with --type, --under and --title, or --target without --propose.",
    );
  }
  if (multiFlags[REMOVE_CAPABILITY_CRITERION_FLAG]?.length) {
    throw new CLIError(`--${REMOVE_CAPABILITY_CRITERION_FLAG} edits an existing node; a proposed one has no capability criteria to remove.`);
  }
  const { type, under, title, summary, proposed } = flags;
  if (type === undefined || !ADDED_NODE_TYPES.has(type as AddedNodeType)) {
    throw new CLIError(type === undefined ? "--propose needs --type." : `Invalid --type "${type}".`, "Use --type=capability or --type=constraint.");
  }
  if (under === undefined || title === undefined) {
    throw new CLIError("--propose needs --under=<area> and --title=<text>.", "List the live areas with `rex product show`.");
  }
  const added = parseCapabilityCriteria(multiFlags[CAPABILITY_CRITERION_FLAG]);

  let now!: Date;
  const { result: out } = await withPrdModelTransaction(rexDir, (model) => {
    now = new Date();
    const recorded = placeOrExplain(() =>
      recordProposal(
        model.tree,
        ref,
        {
          type: type as AddedNodeType,
          under,
          title,
          ...(summary !== undefined ? { summary } : {}),
          ...(proposed !== undefined ? { proposed } : {}),
          ...(added.length ? { criteria: { add: added } } : {}),
        },
        now,
      ),
    );
    const index = indexTree(recorded.tree);
    return { tree: recorded.tree, result: { ...recorded, changeNode: index.resolve(recorded.change)!, areaNode: index.resolve(recorded.proposal.under)! } };
  });

  const { change, proposal } = out;
  const store = await resolveStore(rexDir);
  await store.appendLog({
    timestamp: now.toISOString(),
    event: "change_proposed",
    itemId: change,
    detail: `${proposal.type} under ${proposal.under}: ${proposal.title}`,
  });
  const warnings = pendingPlacementWarnings(out.pending, out.blockedBy);
  if (flags.format === "json") {
    const node = { target: proposal.target, under: proposal.under, title: proposal.title, type: proposal.type };
    return result(JSON.stringify({ change, proposed: node, ...(warnings.length ? { warnings } : {}) }, null, 2));
  }
  result(
    `Proposed for ${nodeLabel(out.changeNode)} ${out.changeNode.title}: new ${proposal.type} "${proposal.title}" under ${describe(out.areaNode)}. ` +
      "It joins the product layer when the change is applied.",
  );
  for (const w of warnings) warn(w);
}

async function applyChange(rexDir: string, ref: string, flags: Record<string, string>): Promise<void> {
  let appliedAt!: string;
  const { result: out } = await withPrdModelTransaction(rexDir, (model) => {
    const now = new Date();
    appliedAt = now.toISOString();
    // A change with nowhere to go gets a generated home first (core/generated-home.ts).
    const applied = applyOrExplain(() =>
      applyAmendmentsWithHome(model.tree, ref, { appliedAt, now, force: flags.force === "true" }, { productTitle: model.title }));
    // Logged by id: ref may be a display id, which can later name another change.
    const change = indexTree(applied.tree).resolve(ref)!;
    return { tree: applied.tree, result: { change, applied: applied.applied, tree: applied.tree } };
  });
  const { change, applied } = out;
  const store = await resolveStore(rexDir);
  await store.appendLog({
    timestamp: appliedAt,
    event: "change_applied",
    itemId: change.id,
    detail: applied.length ? applied.map((a) => `${a.delta} ${a.nodeId}`).join(", ") : "no amendments",
  });
  if (flags.format === "json") return result(JSON.stringify({ change: change.id, appliedAt, applied }, null, 2));
  const index = indexTree(out.tree, { includeTombstones: true });
  result([
    `Applied ${nodeLabel(change)} ${change.title}.`,
    ...(applied.length ? applied.map((a) => `  ${a.delta} ${describe(index.resolve(a.nodeId))}`) : ["  It carried no amendments."]),
  ].join("\n"));
}

/** The CLI's message and suggestion for a refusal: its own wording by kind, never the MCP text. */
function placementRefusal(err: ChangePlacementError): CLIError {
  switch (err.kind) {
    case "not-a-target":
      return new CLIError(err.plain, "List the live capabilities and constraints with `rex product show`.");
    case "not-an-area":
      return new CLIError(err.plain, "List the live areas with `rex product show`.");
    case "content-needs-amends":
      return new CLIError("--proposed and capability criteria describe an amendment: pass --relation=amends with them.");
    case "nothing-to-modify":
      return new CLIError(
        err.plain,
        `Pass --proposed="...", --${CAPABILITY_CRITERION_FLAG}="<id>: <text>" or --${REMOVE_CAPABILITY_CRITERION_FLAG}=<id>, or use --relation=touches.`,
      );
    case "applied-change-amends":
      return new CLIError(err.plain, "Pass --relation=touches with --target, and no --proposed or capability criteria.");
    case "not-touched":
    case "already-amends":
    case "already-proposed":
    case "rule-errors":
    case "apply-problems":
    case "no-such-change":
    case "change-not-open":
    case "empty-title":
    case "invalid-proposal":
      return new CLIError(err.plain);
  }
}

/** Run a placement; a refusal is rendered by kind with CLI commands and flags. */
function placeOrExplain<T>(place: () => T): T {
  try {
    return place();
  } catch (err) {
    if (err instanceof ChangePlacementError) throw placementRefusal(err);
    throw err;
  }
}

/** Run apply, naming the placement flags that supply a modified amendment's content when it has none. */
function applyOrExplain<T>(apply: () => T): T {
  try {
    return apply();
  } catch (err) {
    if (err instanceof ApplyAmendmentsError && err.problems.some((p) => p.endsWith(NOTHING_TO_MODIFY))) {
      throw new CLIError(
        err.message,
        `A modified amendment's content comes from rex change place --relation=amends with --proposed="..." or --${CAPABILITY_CRITERION_FLAG}="<id>: <text>".`,
      );
    }
    throw err;
  }
}

function describe(node: RuleNode | undefined): string {
  return node ? `${nodeLabel(node)} ${node.title}` : "(unknown node)";
}
