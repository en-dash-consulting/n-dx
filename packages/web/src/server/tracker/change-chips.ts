/**
 * What a change's tracker chip says (Plan's Open changes rows and the change
 * detail): the work refs the change links to, and its work item's state with
 * the time it was known. Pure: the route reads the PRD, the activity log and
 * the item-state cache (item-state.ts) and passes them in, so a chip never
 * calls the tracker.
 *
 * The state is the newer of the one a sync tick last read for the change's
 * first ref (`read`) and the profile's status for the last event whose call
 * ndx made (`ok` or `duplicate`; `set`); null before either, which the row
 * shows as "state unknown".
 */

import type { PRDItem } from "../rex-gateway.js";
import { walkTree } from "../rex-gateway.js";
import type { TrackerActivityEntry } from "./activity-log.js";
import type { CachedItemState } from "./item-state.js";
import { itemLinkRefs, type LinkFields } from "./link-refs.js";
import type { TrackerMapping } from "./server-profiles.js";

export interface TrackerChip {
  refs: string[];
  state: string | null;
  /** When the state was read or set (ISO); absent with no state. */
  stateAt?: string;
  /** `read`: a sync tick read it from the tracker; `set`: ndx's own call put the item there. */
  stateFrom?: "read" | "set";
}

/** The tracker status sync last set for `rexId`, and when, or null. */
export function trackerStateOf(entries: readonly TrackerActivityEntry[], rexId: string, mapping: TrackerMapping): { state: string; at: string } | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry.rexId !== rexId || (entry.result !== "ok" && entry.result !== "duplicate")) continue;
    const state = mapping.statusMap[entry.event];
    return state ? { state, at: entry.at } : null;
  }
  return null;
}

/** The chip's state: the newer of what a tick read and what ndx set. */
function chipState(read: CachedItemState | undefined, set: { state: string; at: string } | null): Pick<TrackerChip, "state" | "stateAt" | "stateFrom"> {
  const readState = read?.state !== undefined && read.readAt ? { state: read.state, at: read.readAt } : null;
  if (readState && (!set || Date.parse(readState.at) >= Date.parse(set.at))) return { state: readState.state, stateAt: readState.at, stateFrom: "read" };
  if (set) return { state: set.state, stateAt: set.at, stateFrom: "set" };
  return { state: null };
}

/**
 * A chip for each change that links to a work item, by change id, and for
 * each one sync created a work item for that is not linked yet (no refs, its
 * state set), so it is never offered "Create in tracker" twice. Other
 * changes have none. `states` is the item-state cache, by ref.
 */
export function changeChips(
  items: PRDItem[],
  entries: readonly TrackerActivityEntry[],
  mapping: TrackerMapping,
  states: Readonly<Record<string, CachedItemState>> = {},
): Record<string, TrackerChip> {
  const chips: Record<string, TrackerChip> = {};
  for (const { item } of walkTree(items)) {
    if (item.type !== "change") continue;
    const refs = itemLinkRefs(item as PRDItem & LinkFields);
    const chip = { refs, ...chipState(refs[0] === undefined ? undefined : states[refs[0]], trackerStateOf(entries, item.id, mapping)) };
    if (refs.length > 0 || chip.state !== null) chips[item.id] = chip;
  }
  return chips;
}

/**
 * The work items a sync tick reads the state of: each open change's first
 * ref, the one its chip shows. A completed change's chip keeps the state
 * last read.
 */
export function openChangeRefs(items: PRDItem[]): string[] {
  const refs: string[] = [];
  for (const { item } of walkTree(items)) {
    if (item.type !== "change" || item.status === "completed" || item.status === "deleted") continue;
    const [ref] = itemLinkRefs(item as PRDItem & LinkFields);
    if (ref) refs.push(ref);
  }
  return refs;
}
