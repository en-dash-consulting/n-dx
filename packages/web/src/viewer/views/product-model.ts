/**
 * View model for the v2 product layer and change layer.
 *
 * The Product page, the Changes view and the capability page read these
 * shapes and nothing else — no fetch, no store, no rex import. The viewer
 * cannot import rex (that crosses the server boundary and goes through
 * `src/server/rex-gateway.ts`), so the wire types are declared here the way
 * every other view declares its own. `server/routes-rex/product.ts` builds
 * these shapes from rex's v2 model and declares the server-side twins; a
 * type test in `routes-rex-product.test.ts` fails when the two drift.
 *
 * ## Derived fields are inputs, not outputs
 *
 * Capability `status` and `health`, a change's `stage` and a capability's
 * open-change overlays are *computed* values: the v2 schema deliberately
 * gives them no stored field (see `rex/schema/v2`). Status and health are
 * rex's (`productReport`); the server maps a change onto a stage. They arrive
 * here already computed. The helpers below only order and group them.
 *
 * @module viewer/views/product-model
 */

// ── Capability status and health ─────────────────────────────────────

/**
 * Where a capability's spec stands relative to the build. Always computed:
 * `revised` means the requirement moved ahead of what was built, which is
 * the signal a status board cannot show.
 */
export type CapabilityStatus = "proposed" | "changing" | "met" | "revised" | "retired";

/** Whether a product node is working right now. Computed from open fixes. */
export type CapabilityHealth = "ok" | "defective";

/** Display order: unbuilt first, then in flight, then settled. */
export const CAPABILITY_STATUS_ORDER: readonly CapabilityStatus[] = [
  "proposed",
  "changing",
  "revised",
  "met",
  "retired",
];

export const CAPABILITY_STATUS_LABELS: Readonly<Record<CapabilityStatus, string>> = {
  proposed: "Proposed",
  changing: "Changing",
  met: "Met",
  revised: "Revised",
  retired: "Retired",
};

export const CAPABILITY_HEALTH_LABELS: Readonly<Record<CapabilityHealth, string>> = {
  ok: "OK",
  defective: "Defective",
};

// ── Change stage ─────────────────────────────────────────────────────

/**
 * A change's position in its own lifecycle. Computed from its state.
 *
 * **Provisional — this vocabulary is not yet fixed by the schema.** The v2
 * schema has no stage field and no stage concept (grep `stage` over
 * `rex/schema/v2.ts`: nothing), and these six values do not line up with
 * `VALID_STATUSES` either. They are this view's reading of "work grouped by
 * planned release and stage", chosen so a change's state fields map onto them
 * — `ready` from `ready`, `applied` from `appliedIn`, `shipped` from
 * `shippedIn`.
 *
 * Rex's derived product status has no stage either, so `stageOf` in
 * `server/routes-rex/product.ts` maps a change onto these values. If rex
 * grows a stage, adopt its vocabulary here, there and in the fixtures
 * together.
 */
export type ChangeStage = "proposed" | "ready" | "in-progress" | "awaiting-apply" | "applied" | "shipped";

/** Display order within a release group: earliest stage first. */
export const CHANGE_STAGE_ORDER: readonly ChangeStage[] = [
  "proposed",
  "ready",
  "in-progress",
  "awaiting-apply",
  "applied",
  "shipped",
];

export const CHANGE_STAGE_LABELS: Readonly<Record<ChangeStage, string>> = {
  proposed: "Proposed",
  ready: "Ready",
  "in-progress": "In progress",
  "awaiting-apply": "Waiting for a steward to apply it",
  applied: "Applied",
  shipped: "Shipped",
};

/**
 * Stages past the point of work: the change's amendments are on the map.
 * The Changes view collapses them behind a count, because open work is what a
 * reader comes for.
 */
export function isAppliedStage(stage: ChangeStage): boolean {
  return stage === "applied" || stage === "shipped";
}

/** Heading for changes with no `plannedRelease`. */
export const UNSCHEDULED_RELEASE_LABEL = "Unscheduled";

/**
 * Everyone a change row is assigned to: the change's own assignee, then its
 * open tasks' — the identities `ndx work --mine` could select the work by.
 */
export function changeAssignees(change: { assignee?: string; taskAssignees?: string[] }): string[] {
  return [...(change.assignee ? [change.assignee] : []), ...(change.taskAssignees ?? [])];
}

/** A change's id as change lists show it: its display id, else the first eight characters of its id. */
export function shortChangeId(change: { id: string; displayId?: string }): string {
  return change.displayId ?? change.id.slice(0, 8);
}

// ── Product layer ────────────────────────────────────────────────────

/** How a change moves a capability's spec. */
export type AmendmentDelta = "added" | "modified" | "removed";

/**
 * A change that is open against a capability, rendered as an overlay on the
 * capability's row: what is coming, before it is true.
 */
export interface OpenChangeOverlay {
  id: string;
  displayId?: string;
  title: string;
  /** Short name, shown in place of the title when present. */
  shortTitle?: string;
  stage: ChangeStage;
  /** Absent when the change only touches the capability without amending it. */
  delta?: AmendmentDelta;
}

/** One capability as the Product page lists it. */
export interface CapabilityRow {
  id: string;
  displayId?: string;
  title: string;
  statement?: string;
  status: CapabilityStatus;
  health: CapabilityHealth;
  /** A person has read the spec text. */
  specReviewed?: boolean;
  /**
   * How many criteria the capability has. A count rather than the criteria
   * themselves because the Product page lists every capability and never
   * renders their text; the capability page carries the array instead and
   * drops this field, so the two can never disagree.
   */
  criteriaCount: number;
  openChanges: OpenChangeOverlay[];
}

/** One constraint. Constraints carry health but no capability status. */
export interface ConstraintRow {
  id: string;
  displayId?: string;
  title: string;
  statement?: string;
  health: CapabilityHealth;
  /** `"all"` binds every product node; otherwise the titles it binds. */
  appliesTo: "all" | string[];
  openChanges: OpenChangeOverlay[];
}

/** An area and the capabilities under it. */
export interface AreaSection {
  id: string;
  /** Frozen v2 slug: the area's address, `/product/area/<slug>`. */
  slug: string;
  displayId?: string;
  title: string;
  summary?: string;
  stewards?: string[];
  capabilities: CapabilityRow[];
  /**
   * Distinct open changes that touch or amend the area or a node in it, or add
   * a node under one; the server works it out. The area map counts these.
   */
  openChangeIds: string[];
}

/** Everything the Product page renders. */
export interface ProductMap {
  /** The project statement from the root `index.md`. */
  statement?: string;
  areas: AreaSection[];
  constraints: ConstraintRow[];
}

// ── Change layer ─────────────────────────────────────────────────────

/** A capability or constraint a change amends. */
export interface AmendedNode {
  id: string;
  title: string;
  delta: AmendmentDelta;
}

/** A product node a change works on without amending it. */
export interface TouchedNode {
  id: string;
  title: string;
}

/** One change as the Changes view lists it. */
export interface ChangeRow {
  id: string;
  displayId?: string;
  title: string;
  /** Short name, shown in place of the title when present. */
  shortTitle?: string;
  /** Plain-language summary for non-coders; shown in place of the title when present. */
  summary?: string;
  intent?: string;
  stage: ChangeStage;
  priority?: string;
  /** Marked to lead the Inbox and Open changes (`compareChangeOrder`). */
  prioritized?: boolean;
  /** Level of effort in engineer-weeks. */
  loe?: number;
  spike?: boolean;
  assignee?: string;
  /** Distinct assignees of the change's open tasks and subtasks; `ndx work --mine` selects by them too. */
  taskAssignees?: string[];
  plannedRelease?: string;
  shippedIn?: string;
  /** When the change was applied; set on applied history. */
  appliedAt?: string;
  /** Placement on the map still needs a decision. */
  needsPlacement?: boolean;
  /** Open and held for placement by rex: `ndx work` refuses it. Absent on applied history. */
  awaitsPlacement?: boolean;
  /** In the Inbox: open with `needsPlacement`, held or not. The rows the Inbox lists and its count. */
  inbox?: boolean;
  amends: AmendedNode[];
  touches: TouchedNode[];
  taskCount: number;
  completedTaskCount: number;
  /** No live tasks and no nested change: `ndx work` runs the change as one unit. */
  runsAsOneTask?: boolean;
  /** No acceptance criteria on the change, or on one of its open tasks. */
  criteriaGap: boolean;
  /** Distinct blockers, on the change or its open tasks, that are not completed. */
  openBlockers: number;
  /**
   * The areas whose `openChangeIds` list this change, in the map's order.
   * Absent on applied history and on an open change no area counts.
   */
  areas?: AreaRef[];
}

/** An area an open change counts toward: what Open changes' area filter matches and names. */
export interface AreaRef {
  id: string;
  slug: string;
  title: string;
}

// ── Plan's glance read ───────────────────────────────────────────────

/** The stages an open change can be in. */
export type OpenChangeStage = Exclude<ChangeStage, "applied" | "shipped">;

/** One placed open change, as Plan's open-changes glance shows it. */
export interface GlanceChange {
  id: string;
  displayId?: string;
  title: string;
  /** Short name, shown in place of the title when present. */
  shortTitle?: string;
  /** Plain-language summary for non-coders; shown in place of the title when present. */
  summary?: string;
  stage: OpenChangeStage;
  priority?: string;
  prioritized?: boolean;
  plannedRelease?: string;
  /** Who the change is for. Absent from an older server, and when nobody is. */
  assignee?: string;
  /** Distinct assignees of its open tasks. Absent from an older server, and when none has one. */
  taskAssignees?: string[];
  taskCount: number;
  completedTaskCount: number;
  criteriaGap: boolean;
  openBlockers: number;
  /** The change's tags, for Plan's tag filter. Absent from an older server, and when it has none. */
  tags?: string[];
  /** The first line of its intent, cut short: Open changes' fallback description. Absent when it has no intent. */
  description?: string;
}

/** The unit `ndx work` would run next, and why rex picked it. */
export interface NextPick {
  id: string;
  displayId?: string;
  title: string;
  type: "change" | "task" | "subtask";
  changeId: string;
  changeDisplayId?: string;
  changeTitle: string;
  /** Rex's selection reason code. */
  reason: "in_progress" | "ready_to_finalize" | "priority";
  /** Rex's wording of that reason. Display only. */
  summary: string;
}

/**
 * `GET /api/rex/changes/summary`: stage counts over placed open changes,
 * the Inbox counted apart, the placed open changes and rex's next pick.
 */
export interface ChangeSummary {
  inbox: number;
  /** Inbox changes also counted in a stage: with no capability to place them on, rex does not hold them. */
  inboxInStage: number;
  stages: Record<OpenChangeStage, number>;
  open: GlanceChange[];
  next: NextPick | null;
  /**
   * The project's `rex.applyOn`: under `release` an Awaiting apply change waits
   * for the next `rex release`, not a steward. Absent reads as the default,
   * `complete`.
   */
  applyOn?: "complete" | "review" | "release";
}

// ── Apply ────────────────────────────────────────────────────────────

/** One amendment of an apply and the product node it creates, edits or retires. */
export interface AppliedAmendment {
  delta: AmendmentDelta;
  summary: string;
  node: { id: string; displayId?: string; title: string; type: string };
  /** Where an added node lands. */
  under?: { id: string; displayId?: string; title: string };
}

/** `POST /api/rex/changes/:id/apply/preview` and `…/apply` on a v2 project. */
export interface ChangeApply {
  layout: "v2";
  change: string;
  appliedAt: string;
  applied: AppliedAmendment[];
  /** What the preview was judged on; Apply sends it back, and a moved change answers 409. */
  hash: string;
}

// ── Inbox placement ──────────────────────────────────────────────────

/** How a change relates to the node it is placed on: works on it, or edits its requirements. */
export type PlacementRelation = "touches" | "amends";

/** How firmly rex's rules back a candidate, from its score. */
export type PlacementStrength = "strong" | "possible" | "weak";

/** A best guess's strength as the Inbox shows it: the candidate's, or "tied" when two lead. */
export type GuessStrength = PlacementStrength | "tied";

/** One candidate home on the placement shortlist, best first. */
export interface PlacementCandidate {
  target: string;
  type: "capability" | "constraint";
  title: string;
  /** Title of the candidate's nearest area; empty when it sits under none. */
  area: string;
  statement?: string;
  criteria: Array<{ id: string; text: string }>;
  score: number;
  strength: PlacementStrength;
  /** Which rules fired. */
  reasons: string[];
  /** Other open changes that already amend this candidate. */
  amendedBy?: string[];
}

/** `GET /api/rex/changes/:id/placement` on a v2 project. */
export interface ChangePlacement {
  layout: "v2";
  change: {
    id: string;
    title: string;
    intent?: string;
    status: string;
    taskCount: number;
    tags?: string[];
    /** When the change was first recorded; absent when neither `createdAt` nor `lastModified` is set. */
    createdAt?: string;
    /** Whole days from `createdAt` to the read. */
    ageDays?: number;
  };
  /** The rules' relation for this change; every candidate carries it. */
  relation: PlacementRelation;
  /** The rule that set `relation`. */
  relationRule: string;
  /** The top two candidates share a score, so their order is arbitrary. */
  tied: boolean;
  shortlist: PlacementCandidate[];
}

/** `GET /api/rex/changes/placements` on a v2 project. */
export interface ChangePlacements {
  layout: "v2";
  /** A change whose shortlist could not be built carries `{ error }` instead. */
  placements: Record<string, ChangePlacement | { error: string }>;
}

/** Criterion edits an `amends` placement carries. */
export interface PlacementCriteriaDelta {
  add?: Array<{ id: string; text: string }>;
  replace?: Array<{ id: string; text: string }>;
  remove?: string[];
}

/** Body of `POST /api/rex/changes/:id/place`. `proposed` and `criteria` need relation `amends`. */
export interface PlaceChangeRequest {
  target: string;
  relation?: PlacementRelation;
  summary?: string;
  proposed?: string;
  criteria?: PlacementCriteriaDelta;
}

/** Answer of `POST /api/rex/changes/:id/place`. */
export interface PlaceChangeResult {
  change: string;
  target: string;
  relation: PlacementRelation;
  /** Problems other open changes cause; the placement is stored anyway. */
  warnings?: string[];
}

/** Body of `POST /api/rex/changes/:id/propose`: a new home when nothing on the shortlist fits. */
export interface ProposeChangeRequest {
  type: "capability" | "constraint";
  /** Live area the new node goes under. */
  under: string;
  title: string;
  summary?: string;
  proposed?: string;
  criteria?: { add: Array<{ id: string; text: string }> };
}

/**
 * Answer of `POST /api/rex/changes/:id/placement/draft` (behind `rex.placementDraft`):
 * the model's pick or proposal, which fills the form. Nothing is written.
 */
export interface PlacementDraft {
  layout: "v2";
  change: string;
  relation: PlacementRelation;
  tied: boolean;
  shortlist: PlacementCandidate[];
  /** The shortlist target the model picked. */
  pick?: string;
  /** A new node the model drafted; the body `/propose` takes. */
  proposal?: ProposeChangeRequest;
  /** The model asked; absent when `rex.placement.models` turns the text model off. */
  model?: string;
  warnings: string[];
}

/**
 * Why rex refused a placement or a proposal: the `kind` of a 422 answer from
 * `/place`, `/propose` or `/unplace`, mirroring rex's `ChangePlacementErrorKind`.
 * `no-such-change` arrives as a 404 instead.
 */
export type PlacementRefusalKind =
  | "not-a-target"
  | "not-touched"
  | "content-needs-amends"
  | "already-amends"
  | "already-proposed"
  | "rule-errors"
  | "nothing-to-modify"
  | "apply-problems"
  | "no-such-change"
  | "change-not-open"
  | "applied-change-amends"
  | "not-an-area"
  | "empty-title"
  | "invalid-proposal";

/** Answer of `POST /api/rex/changes/:id/propose`. */
export interface ProposeChangeResult {
  change: string;
  proposed: { target: string; under: string; title: string; type: "capability" | "constraint" };
  warnings?: string[];
}

// ── Capability page ──────────────────────────────────────────────────

/** One acceptance criterion, with the capability it came from when inherited. */
export interface CapabilityCriterion {
  id: string;
  text: string;
  /** Title of the capability this criterion is inherited from. */
  inheritedFrom?: string;
}

/** One entry in a capability's history: a change that moved it. */
export interface CapabilityHistoryEntry {
  changeId: string;
  changeDisplayId?: string;
  changeTitle: string;
  stage: ChangeStage;
  delta?: AmendmentDelta;
  /** Release the change shipped in. */
  shippedIn?: string;
  /** ISO timestamp of the stage the entry records. */
  at?: string;
}

/** A file or directory the capability is built in. */
export interface CodeSite {
  path: string;
  /** What the site does for the capability ("entry point", "tests", …). */
  role?: string;
}

/**
 * Everything the capability page renders.
 *
 * Carries `criteria` in place of `CapabilityRow`'s `criteriaCount` — the page
 * renders the criteria and counts them from the array, so a separate count
 * would be a second place to hold one number and a way for the heading to
 * contradict the list below it.
 */
export interface CapabilityDetail extends Omit<CapabilityRow, "criteriaCount"> {
  /** The capability was met at some point (rex recorded `metAt`). */
  met: boolean;
  /** Met once, and its spec no longer hashes to `metAt`. Never true when `met` is false. */
  specChangedSinceMet: boolean;
  areaId: string;
  areaTitle: string;
  criteria: CapabilityCriterion[];
  dependsOn: Array<{ id: string; title: string }>;
  history: CapabilityHistoryEntry[];
  code: CodeSite[];
  /** Open changes amending this capability, with what each would change. */
  pendingAmendments: PendingAmendment[];
  /**
   * Inbox changes held for placement that amend or touch this capability, such
   * as the draft a spec edit here makes. Never in `openChanges`.
   */
  inboxChanges: HeldChange[];
}

/** An Inbox change held for placement: an overlay with no stage, since it has not entered one. */
export type HeldChange = Omit<OpenChangeOverlay, "stage">;

/** One open change's edit to a capability: a replacement statement and criterion deltas. */
export interface PendingAmendment {
  changeId: string;
  changeDisplayId?: string;
  changeTitle: string;
  stage: ChangeStage;
  delta: AmendmentDelta;
  summary: string;
  /** The replacement statement, when the amendment carries one. */
  proposed?: string;
  criteria?: {
    add: Array<{ id: string; text: string }>;
    replace: Array<{ id: string; text: string }>;
    remove: string[];
  };
}

/** An Inbox change whose top placement candidate sits in the area: rex's best guess, not a placement. */
export interface AreaInboxGuess {
  id: string;
  displayId?: string;
  title: string;
  target: { id: string; title: string; type: "capability" | "constraint" };
  relation: PlacementRelation;
  /** `tied` when the top two candidates share a score, as the Inbox page shows it. */
  strength: PlacementStrength | "tied";
}

/** An applied change that amended or touched the area or a node in it. */
export interface AreaAppliedChange {
  id: string;
  displayId?: string;
  title: string;
  /** Short name, shown in place of the title when present. */
  shortTitle?: string;
  appliedAt?: string;
  shippedIn?: string;
}

/** Everything the area view renders; the server computes every field. */
export interface AreaDetail {
  id: string;
  slug: string;
  displayId?: string;
  title: string;
  summary?: string;
  stewards: string[];
  counts: {
    capabilities: number;
    constraints: number;
    met: number;
    changing: number;
    defective: number;
    openChanges: number;
  };
  capabilities: CapabilityRow[];
  /** Constraints that bind the area or any of its capabilities. */
  constraints: ConstraintRow[];
  /** Open changes amending or touching the area or its capabilities. */
  openChanges: OpenChangeOverlay[];
  inbox: AreaInboxGuess[];
  /** The five most recently applied, newest first. */
  recentlyApplied: AreaAppliedChange[];
  /** The files each capability lists in `realizedBy`. Empty until code is linked. */
  code: Array<{ capabilityId: string; path: string }>;
}

/**
 * A direct edit to a product node, as the capability page submits it.
 *
 * Mirrors what `rex product edit` sends: the spec as the author now wants it,
 * plus whether the move is **editorial**. Editorial means the wording moved
 * and nothing was asked for — the node stays met and the edit is recorded as
 * history. Anything else leaves the node revised and drafts a change to build
 * the difference, so the two are not interchangeable and the author is the
 * only one who can tell them apart.
 *
 * The outcome is not decided here. The page submits the edit and renders the
 * capability it is given back, the same way every other derived field on this
 * page arrives already computed.
 */
export interface ProductEdit {
  /** Id of the node being edited. */
  id: string;
  /** The statement as edited. */
  statement: string;
  /**
   * Criteria as edited, by id. Inherited criteria are not included: they
   * belong to the capability they come from, and editing one here would be
   * editing a different node than the page says it is editing.
   */
  criteria: Array<{ id: string; text: string }>;
  /** Wording only, nothing to build: the node stays met. */
  editorial: boolean;
}

/**
 * Whether a product node can be edited directly at all.
 *
 * A retired node is no longer live, and rex refuses an edit to one outright
 * rather than editing part of it — so the form does not render instead of
 * offering an edit that would be refused on submit.
 */
export function isEditable(capability: Pick<CapabilityRow, "status">): boolean {
  return capability.status !== "retired";
}

/**
 * Why "editorial" is unavailable for this node, or null when it is offered.
 *
 * Both cases are rex's, not the page's. `revised` is the one rex refuses
 * outright: the spec has already moved ahead of the build, so re-stamping
 * would mark the unbuilt revision met. `proposed` has never been met, so
 * there is no met spec to re-stamp and the flag changes nothing. Saying so
 * beside a disabled checkbox is the difference between knowing before typing
 * and being refused afterwards.
 */
export function editorialBlockedReason(capability: Pick<CapabilityRow, "status">): string | null {
  if (capability.status === "revised") {
    return "Already revised: the spec has moved ahead of the build, so re-stamping it would mark the unbuilt revision met.";
  }
  if (capability.status === "proposed") {
    return "Not met yet: there is no met spec to re-stamp, so an edit here is just the spec changing.";
  }
  return null;
}

// ── Grouping and ordering ────────────────────────────────────────────

/** Priority levels, most important first; a missing or unknown priority reads as medium. */
const PRIORITY_RANK: Readonly<Record<string, number>> = { critical: 0, high: 1, medium: 2, low: 3 };
const DEFAULT_PRIORITY_RANK = PRIORITY_RANK.medium!;

/** Tooltip on the Prioritized tag a flagged change's row shows. */
export const PRIORITIZED_TITLE = "Prioritized: listed ahead of every unflagged change, whatever its priority";

/** The fields {@link compareChangeOrder} reads. */
export type ChangeOrderFields = Pick<ChangeRow, "prioritized" | "priority">;

/**
 * The order the Inbox and Open changes list changes in: prioritized first, then
 * by priority critical, high, medium, low, with a missing priority read as
 * medium. Zero for a tie, so a stable sort keeps each list's own order after it
 * (the Inbox's placement guess, the read's order elsewhere).
 */
export function compareChangeOrder(a: ChangeOrderFields, b: ChangeOrderFields): number {
  const rank = (c: ChangeOrderFields) => (c.priority ? PRIORITY_RANK[c.priority] : undefined) ?? DEFAULT_PRIORITY_RANK;
  return Number(b.prioritized === true) - Number(a.prioritized === true) || rank(a) - rank(b);
}

/** `changes` in {@link compareChangeOrder}'s order, ties in their given order; the input is not modified. */
export function orderChanges<T extends ChangeOrderFields>(changes: readonly T[]): T[] {
  return [...changes].sort(compareChangeOrder);
}

/** Changes at one stage, within one release group. */
export interface StageGroup {
  stage: ChangeStage;
  changes: ChangeRow[];
}

/** One release heading on the Changes view, with its stages. */
export interface ReleaseGroup {
  /** The planned release, or `undefined` for the unscheduled group. */
  release?: string;
  label: string;
  stages: StageGroup[];
  changeCount: number;
  /** Changes at an applied or shipped stage (`isAppliedStage`). */
  appliedCount: number;
}

/** A release segment that may be read as a number: digits and nothing else. */
const NUMERIC_SEGMENT = /^\d+$/;

/**
 * A version label: dot-separated digits, optionally a `-` prerelease of
 * dot-separated alphanumeric identifiers (`1.0.0`, `0.10`, `1.0.0-rc.1`).
 * A leading `v`/`V` (git-tag style, `v0.10.0`) is allowed and carries no
 * precedence, so `1.0.0` and `v1.0.0` compare equal; each keeps its own label.
 * Build metadata (`+…`) is not accepted; it carries no precedence in semver.
 */
const VERSION = /^[vV]?(\d+(?:\.\d+)*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

/** Semver prerelease precedence: numeric identifiers below alphanumeric ones. */
function comparePrerelease(a: string, b: string): number {
  const left = a.split(".");
  const right = b.split(".");
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const l = left[i]!;
    const r = right[i]!;
    const lNum = NUMERIC_SEGMENT.test(l);
    const rNum = NUMERIC_SEGMENT.test(r);
    if (lNum && rNum) {
      const diff = Number(l) - Number(r);
      if (diff !== 0) return diff;
    } else if (lNum !== rNum) {
      return lNum ? -1 : 1;
    } else if (l !== r) {
      return l < r ? -1 : 1;
    }
  }
  return left.length - right.length;
}

/**
 * Order two release labels, oldest first.
 *
 * Two version labels (`VERSION`) compare by semver: the numeric core segment
 * by segment, so `0.9.0` precedes `0.10.0`, then a prerelease below its
 * release, so `1.0.0-rc.1` precedes `1.0.0`. The pattern tests every segment
 * on purpose: `Number.parseInt` stops at the first non-digit, so a
 * parse-and-check-for-NaN guard reads `2026-Q4` as the number 2026 and two
 * quarters compare equal.
 *
 * Anything else — quarters, codenames, a version against a codename — is
 * ordered as text. `plannedRelease` is free text with no validation behind it,
 * so only labels that are unambiguously versions get version precedence.
 *
 * rex orders releases with `compareReleases` in `packages/rex/src/schema/release.ts`
 * (selection, `stale-release-plan`, the product report). The viewer cannot
 * import rex at run time, so this copy stays; keep the two in step.
 */
function compareReleases(a: string, b: string): number {
  const left = VERSION.exec(a);
  const right = VERSION.exec(b);
  if (!left || !right) return a.localeCompare(b);
  const leftCore = left[1]!.split(".");
  const rightCore = right[1]!.split(".");
  for (let i = 0; i < Math.max(leftCore.length, rightCore.length); i++) {
    const diff = Number(leftCore[i] ?? 0) - Number(rightCore[i] ?? 0);
    if (diff !== 0) return diff;
  }
  const leftPre = left[2];
  const rightPre = right[2];
  if (leftPre === undefined || rightPre === undefined) {
    // A release outranks its own prerelease.
    return (leftPre === undefined ? 1 : 0) - (rightPre === undefined ? 1 : 0);
  }
  return comparePrerelease(leftPre, rightPre);
}

/**
 * Group changes by planned release, then by stage.
 *
 * Releases run newest first (`compareReleases`, reversed): the next release
 * is the one being planned, and history sits below it. The unscheduled group
 * leads while it holds open work — that is where captured changes wait to be
 * placed — and drops to the bottom once everything in it is applied, as a
 * backlog of history. Stages keep `CHANGE_STAGE_ORDER`, so open stages lead
 * and applied ones trail, and empty stages are dropped, so a release heading
 * shows only the stages it actually has. Within a stage, changes run in
 * `compareChangeOrder`'s order: prioritized, then by priority.
 *
 * `plannedRelease` is free text the schema only requires to be a string, so a
 * blank or whitespace-only value is as unscheduled as a missing one — all
 * three land in the backlog rather than under a nameless heading. Surrounding
 * whitespace is trimmed before bucketing too, so `1.0` and ` 1.0 ` are one
 * release and not two headings that read identically.
 */
export function groupChangesByRelease(changes: readonly ChangeRow[]): ReleaseGroup[] {
  const byRelease = new Map<string, ChangeRow[]>();
  const unscheduled: ChangeRow[] = [];

  for (const change of changes) {
    const release = change.plannedRelease?.trim();
    if (!release) {
      unscheduled.push(change);
      continue;
    }
    const bucket = byRelease.get(release);
    if (bucket) bucket.push(change);
    else byRelease.set(release, [change]);
  }

  const toStages = (rows: ChangeRow[]): StageGroup[] =>
    CHANGE_STAGE_ORDER
      .map((stage) => ({ stage, changes: orderChanges(rows.filter((c) => c.stage === stage)) }))
      .filter((group) => group.changes.length > 0);

  const appliedCount = (rows: ChangeRow[]) => rows.filter((c) => isAppliedStage(c.stage)).length;

  const groups: ReleaseGroup[] = [...byRelease.entries()]
    .sort(([a], [b]) => compareReleases(b, a))
    .map(([release, rows]) => ({
      release,
      label: release,
      stages: toStages(rows),
      changeCount: rows.length,
      appliedCount: appliedCount(rows),
    }));

  if (unscheduled.length > 0) {
    const backlog: ReleaseGroup = {
      label: UNSCHEDULED_RELEASE_LABEL,
      stages: toStages(unscheduled),
      changeCount: unscheduled.length,
      appliedCount: appliedCount(unscheduled),
    };
    if (backlog.appliedCount < backlog.changeCount) groups.unshift(backlog);
    else groups.push(backlog);
  }

  return groups;
}

/** One release heading of Plan's glance. */
export interface GlanceGroup {
  label: string;
  changes: GlanceChange[];
}

/**
 * Group the glance's changes by planned release: newest release first
 * (`compareReleases`, reversed), Unscheduled last. The glance reads like a
 * roadmap, so what is next leads and the backlog trails. A blank release is
 * unscheduled and surrounding whitespace is trimmed, as in
 * `groupChangesByRelease`. Within a group, changes run in `compareChangeOrder`'s
 * order, ties in the order given.
 */
export function groupGlanceByRelease(changes: readonly GlanceChange[]): GlanceGroup[] {
  const byRelease = new Map<string, GlanceChange[]>();
  const unscheduled: GlanceChange[] = [];
  for (const change of changes) {
    const release = change.plannedRelease?.trim();
    if (!release) unscheduled.push(change);
    else byRelease.set(release, [...(byRelease.get(release) ?? []), change]);
  }
  const groups = [...byRelease.entries()]
    .sort(([a], [b]) => compareReleases(b, a))
    .map(([label, rows]) => ({ label, changes: orderChanges(rows) }));
  if (unscheduled.length > 0) groups.push({ label: UNSCHEDULED_RELEASE_LABEL, changes: orderChanges(unscheduled) });
  return groups;
}

/** The one gap chip a row shows: blocked outranks no criteria. */
export function glanceGap(change: Pick<GlanceChange, "criteriaGap" | "openBlockers">): "blocked" | "no-criteria" | null {
  if (change.openBlockers > 0) return "blocked";
  return change.criteriaGap ? "no-criteria" : null;
}

/**
 * A capability the Product page highlights: its spec has moved ahead of the
 * build, or what was built is broken. These are the two rows a reader is
 * looking for, so they are marked rather than left to be found.
 */
export function needsAttention(row: Pick<CapabilityRow, "status" | "health">): boolean {
  return row.status === "revised" || row.health === "defective";
}

/** Capability rows in display order: attention first, then by status, then title. */
export function sortCapabilities(rows: readonly CapabilityRow[]): CapabilityRow[] {
  return [...rows].sort((a, b) => {
    const attention = Number(needsAttention(b)) - Number(needsAttention(a));
    if (attention !== 0) return attention;
    const byStatus = CAPABILITY_STATUS_ORDER.indexOf(a.status) - CAPABILITY_STATUS_ORDER.indexOf(b.status);
    if (byStatus !== 0) return byStatus;
    return a.title.localeCompare(b.title);
  });
}

/** Counts for the Product page's summary row. */
export interface ProductTotals {
  capabilities: number;
  met: number;
  revised: number;
  defective: number;
  openChanges: number;
}

export function productTotals(map: ProductMap): ProductTotals {
  const capabilities = map.areas.flatMap((area) => area.capabilities);
  // The server's per-area set holds changes no capability overlay carries (one
  // that adds a capability, one that removes an area); the area map counts it.
  const openChangeIds = new Set<string>(map.areas.flatMap((area) => area.openChangeIds));
  for (const capability of capabilities) {
    for (const change of capability.openChanges) openChangeIds.add(change.id);
  }
  // A top-level constraint sits under no area, so a change that only touches
  // or amends one is in no area set and no capability overlay.
  for (const constraint of map.constraints) {
    for (const change of constraint.openChanges) openChangeIds.add(change.id);
  }
  return {
    capabilities: capabilities.length,
    met: capabilities.filter((c) => c.status === "met").length,
    revised: capabilities.filter((c) => c.status === "revised").length,
    defective: capabilities.filter((c) => c.health === "defective").length
      + map.constraints.filter((c) => c.health === "defective").length,
    openChanges: openChangeIds.size,
  };
}
