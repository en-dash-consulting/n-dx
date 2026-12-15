/**
 * Bottom bar: which server this window is talking to, the settings cog beside
 * it, live status for each stage, the theme control, help, feedback, and the Commands
 * button on the right that lifts the commands sheet over the page.
 */

import { h } from "preact";
import type { ViewId } from "../api.js";
import { useProjectStatus, useLive, isAnalysisJob } from "../api.js";
import {
  SvFreshnessIndicator,
  RexCompletionIndicator,
  InboxIndicator,
  openInboxCount,
  HenchActivityIndicator,
  INDICATOR_VIEWS,
  LIVE_INDICATOR_VIEWS,
} from "./status-indicators.js";
import { isDeployedMode } from "../deployed-mode.js";
import { isCurrentWorktree } from "./live-tab.js";
import { identityLine, identityTooltip, type ServerIdentity } from "./config-footer.js";
import { PixelIcon } from "./pixel-icons.js";
import { ThemeToggle } from "./theme-toggle.js";
import { GlobalFAQ } from "./faq.js";
import { Feedback } from "./feedback.js";
import { GitStatusChip } from "./git-status-chip.js";
import type { GitStatus } from "../hooks/index.js";

export interface BottomBarProps {
  server?: ServerIdentity | null;
  /**
   * Views this viewer may show. `/api/status` reports all three products even
   * to a scoped viewer, so an indicator is shown only when the view it opens
   * is in scope — otherwise `--scope=sourcevision` would offer a way into Rex.
   */
  validViews: ReadonlySet<ViewId>;
  onNavigate: (view: ViewId) => void;
  onOpenSettings: () => void;
  settingsOpen: boolean;
  onToggleCommands: () => void;
  commandsOpen: boolean;
  /** Working-tree status; a dirty tree shows the uncommitted chip. */
  gitStatus?: GitStatus | null;
  onGitCommitted?: () => void;
}

export function BottomBar({
  server = null,
  validViews,
  onNavigate,
  onOpenSettings,
  settingsOpen,
  onToggleCommands,
  commandsOpen,
  gitStatus = null,
  onGitCommitted = () => {},
}: BottomBarProps) {
  const status = useProjectStatus();
  const analysisLive = validViews.has(LIVE_INDICATOR_VIEWS.analysis) && !isDeployedMode();
  const live = useLive(analysisLive);
  // Only this workspace's analysis: the badge sits in this viewer's bar.
  const job = analysisLive
    ? live?.jobs.find((j) => isAnalysisJob(j) && isCurrentWorktree(j.worktree))
    : undefined;
  const phase = job?.progress?.phase;
  const analysis = job ? { phase: phase ? { index: phase.index, total: phase.total } : null } : null;

  return h("footer", { class: "bottombar", "aria-label": "Status and controls" },
    h("span", { class: "bottombar-server", title: server ? identityTooltip(server) : undefined },
      h("span", { class: `bottombar-dot${server ? "" : " bottombar-dot--off"}`, "aria-hidden": "true" }),
      server ? identityLine(server) : "n-dx",
    ),
    h("button", {
      type: "button",
      class: `bottombar-icon-btn bottombar-settings${settingsOpen ? " active" : ""}`,
      onClick: onOpenSettings,
      title: "Settings",
      "aria-label": "Settings",
      "aria-haspopup": "dialog",
      "aria-expanded": String(settingsOpen),
    }, h(PixelIcon, { name: "settings", variant: "glyph", size: 22 })),

    h("div", { class: "bottombar-status", role: "group", "aria-label": "Project status" },
      status?.sv && validViews.has(INDICATOR_VIEWS.sv)
        ? h(SvFreshnessIndicator, { status: status.sv, onNavigate, tabIndex: 0, analysis }) : null,
      status?.rex && validViews.has(INDICATOR_VIEWS.rex)
        ? h(RexCompletionIndicator, { status: status.rex, onNavigate, tabIndex: 0 }) : null,
      status?.rex && validViews.has("inbox")
        ? h(InboxIndicator, { count: openInboxCount(status.rex), onNavigate, tabIndex: 0 }) : null,
      status?.hench && validViews.has(INDICATOR_VIEWS.hench)
        ? h(HenchActivityIndicator, {
          status: status.hench,
          onNavigate,
          tabIndex: 0,
          liveAvailable: validViews.has(LIVE_INDICATOR_VIEWS.stuck),
        }) : null,
    ),

    h(GitStatusChip, { status: gitStatus, onCommitted: onGitCommitted }),

    h("div", { class: "bottombar-controls" },
      h(ThemeToggle, null),
      h(GlobalFAQ, null),
      // A shared export is read by people who do not run n-dx.
      isDeployedMode() ? null : h(Feedback, { version: server?.version }),
      h("button", {
        type: "button",
        class: "bottombar-commands",
        onClick: onToggleCommands,
        "aria-expanded": String(commandsOpen),
        "aria-controls": "commands-sheet",
        // Stated, because the label drops at phone width (shell.css).
        "aria-label": "Commands",
      },
        h("span", { class: "bottombar-commands-glyph", "aria-hidden": "true" }, "⌘"),
        h("span", { class: "bottombar-commands-label" }, "Commands"),
        h("span", { class: "bottombar-commands-caret", "aria-hidden": "true" }, "▲"),
      ),
    ),
  );
}
