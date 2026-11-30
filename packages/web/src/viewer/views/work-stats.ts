/**
 * Work's Statistics: across the top, a carousel of burn-down style trend
 * panels (`work-trends.ts`: task completion per day or sprint, run error rate,
 * throughput, tokens per completed task); under it the overview figures
 * (total, done, active, pending, blocked, deferred) with overall progress,
 * where the status breakdown used to be, beside structure health. It reads
 * what the Rex dashboard reads and draws its parts; change progress stays off
 * Work, and the status and priority breakdown is the full Rex dashboard's
 * (the tile's Open).
 *
 * Also the PRD tools side panel: the dashboard's quick actions, kept on Work
 * while the redesign finds them a home.
 *
 * @module viewer/views/work-stats
 */

import { h } from "preact";
import type { NavigateTo } from "../types.js";
import {
  PrdQuickActions,
  StatsRow,
  StatusProgressBar,
  StructureHealthPanel,
  useDashboardData,
} from "./rex-dashboard.js";
import { TrendCarousel } from "./work-trends.js";

export function WorkStats() {
  const { data, loading, error, health } = useDashboardData();
  return h("div", { class: "work-stats rex-dash" },
    // Full width, first: the trends read their own data, so they show while the PRD loads.
    h(TrendCarousel, null),
    loading
      ? h("p", { class: "work-stats-empty", role: "status" }, "Loading…")
      : error
        ? h("p", { class: "work-stats-empty" }, error)
        : !data
          ? h("p", { class: "work-stats-empty" }, "No PRD data available.")
          : h("div", { class: "work-stats-panels" },
              h("section", { class: "work-stats-overview", "aria-label": "Overview" },
                h(StatsRow, { stats: data.stats }),
                h(StatusProgressBar, { stats: data.stats, percentComplete: data.percentComplete }),
              ),
              health ? h(StructureHealthPanel, { health }) : null,
            ),
  );
}

export function PrdTools({ navigateTo }: { navigateTo: NavigateTo }) {
  return h("div", { class: "prd-tools rex-dash" },
    h("p", { class: "prd-tools-intro" }, "Open the task tree, check the PRD's structure, or undo a reshape."),
    h(PrdQuickActions, { navigateTo }),
  );
}
