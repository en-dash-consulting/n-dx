/**
 * Live's Ready next section: the queue planner's lanes, shown in Live's
 * side column while `hench.readyNext` is on.
 *
 * The plan is `GET /api/hench/plan-queue`, which spawns
 * `ndx work --plan-queue --format=json`; this file only lays it out. Each lane
 * shows the command that runs it and the reason for each of its tasks; the
 * ready tasks left out are listed with theirs. Advisory: nothing here starts
 * a run. On a v1 PRD the server answers `{ layout: "v1" }` without planning,
 * and with no PRD `{ layout: "none" }`; the section says which, naming
 * migrate or init, rather than raising an error.
 *
 * @module web/viewer/views/live-ready-next
 */

import { h } from "preact";
import { useEffect, useState } from "preact/hooks";
import { laneWorktreeNote } from "../utils/own-worktree-note.js";
import { resolveCliLabel, useCliName } from "../hooks/index.js";
import type { PlannedTask as PlanTask, QueuePlan } from "../external.js";
import type { NavigateTo } from "../types.js";

/** The registry key in routes-features.ts. */
export const READY_NEXT_FEATURE = "hench.readyNext";

/**
 * `GET /api/hench/plan-queue` when nothing was planned: a v1 PRD (the planner
 * plans v2 only) or no PRD at all.
 */
interface QueuePlanUnplanned {
  layout: "v1" | "none";
}

/** What `GET /api/hench/plan-queue` answers with 200 (`handlePlanQueue` in routes-hench.ts). */
type QueuePlanResponse = QueuePlan | QueuePlanUnplanned;

function isUnplanned(body: QueuePlanResponse): body is QueuePlanUnplanned {
  const layout = (body as Partial<QueuePlanUnplanned>).layout;
  return layout === "v1" || layout === "none";
}

/** `{cli}` is the project's CLI name (resolveCliLabel). */
export const READY_NEXT_V1_NOTE =
  "Ready next plans v2 PRDs (product/ and changes/); this project is still on v1. Run `{cli} migrate` to move it.";

/** `{cli}` is the project's CLI name (resolveCliLabel). */
export const READY_NEXT_NONE_NOTE =
  "Ready next plans the project's PRD, and this project has none yet. Run `{cli} init` to set one up.";

/** A planned task: its title opens the task, as Work › Now's Up next rows do. */
function TaskLine({ task, navigateTo }: { task: PlanTask; navigateTo: NavigateTo }) {
  return h("li", { class: "live-ready-task" },
    h("a", {
      class: "live-queue-item",
      href: "#",
      onClick: (e: MouseEvent) => { e.preventDefault(); navigateTo("prd", { taskId: task.id }); },
    }, h("span", { class: "live-card-title" }, task.rowText ?? task.title)),
    h("span", { class: "live-card-chain" }, task.reason));
}

/**
 * Ready next. `refreshKey` re-reads the plan when it changes; Live passes the
 * ids of the queue and the running runs, so the plan follows the work rather
 * than spawning a planner on every poll.
 */
export function ReadyNext({ refreshKey, navigateTo }: { refreshKey: string; navigateTo: NavigateTo }) {
  const [plan, setPlan] = useState<QueuePlanResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cliName = useCliName();

  useEffect(() => {
    let cancelled = false;
    fetch("/api/hench/plan-queue")
      .then(async (res) => {
        const body = await res.json() as QueuePlanResponse & { error?: string };
        if (cancelled) return;
        if (res.ok) { setPlan(body); setError(null); } else setError(body.error ?? `Could not plan the queue (${res.status})`);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not plan the queue");
      });
    return () => { cancelled = true; };
  }, [refreshKey]);

  // Rendered inside Live's queue section, which is labelled by this heading.
  return h("div", { class: "live-ready" },
    h("h3", { id: "live-ready-h", class: "live-side-title" }, "Ready next"),
    error
      ? h("p", { class: "live-error", role: "alert" }, error)
      : plan === null
        ? h("p", { class: "live-muted", role: "status" }, "Planning…")
        : isUnplanned(plan)
          ? h("p", { class: "live-muted", role: "status" },
            resolveCliLabel(plan.layout === "v1" ? READY_NEXT_V1_NOTE : READY_NEXT_NONE_NOTE, cliName))
          : [
            h("p", { key: "s", class: "live-muted" }, plan.summary),
            plan.lanes.length > 0
              ? h("ol", { key: "l", class: "live-ready-lanes" }, plan.lanes.map((lane, i) =>
                h("li", { key: lane.changeId, class: "live-ready-lane" },
                  h("span", { class: "live-side-title" }, `Track ${i + 1}`),
                  // Two runs in one checkout collide: a later track's command adds or reuses a worktree of its own.
                  lane.ownWorktree
                    ? h("p", { class: "live-ready-worktree" }, laneWorktreeNote(lane))
                    : null,
                  h("code", { class: "live-ready-command" }, lane.command),
                  h("ul", null, lane.tasks.map((t) => h(TaskLine, { key: t.id, task: t, navigateTo }))))))
              : null,
            plan.excluded.length > 0
              ? h("details", { key: "x", class: "live-ready-excluded" },
                h("summary", null, `Not in a track (${plan.excluded.length})`),
                h("ul", null, plan.excluded.map((t) => h(TaskLine, { key: t.id, task: t, navigateTo }))))
              : null,
          ],
  );
}
