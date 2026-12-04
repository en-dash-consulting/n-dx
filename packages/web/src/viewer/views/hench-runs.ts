/**
 * Hench Runs view — execution history showing past agent runs.
 *
 * Displays a list of runs with task name, status, duration, turns,
 * and token usage. Clicking a run shows the full summary/detail.
 * Each run links back to its Rex task.
 *
 * Data comes from GET /api/hench/runs (list) and
 * GET /api/hench/runs/:id (detail).
 */

import { h } from "preact";
import { ActionIcon, displayTitle, titleTooltip } from "../components/index.js";
import { useState, useEffect, useCallback, useMemo, useRef } from "preact/hooks";
import { replaceAppHistory } from "../base-path.js";
import { REX_STATE_DIRS, stateDirPrefixes } from "../state-paths.js";
import { MetricCard } from "../visualization/index.js";
import {
  BrandedHeader,
  RexTaskLink,
  CopyLinkButton,
  ActiveTasksPanel,
  TaskStartControl,
  DiagnoseInSidecarButton,
  RunVerdictChip,
  isFailedRun,
  newestRunIds,
  ConfigChangedAccept,
  acceptedNotice,
  SandboxGateOffer,
  sandboxGateOf,
  sandboxOffNotice,
} from "../components/index.js";
import type { RunVerdict } from "../components/prd-tree/run-verdict-banner.js";
import { CollapsibleSection } from "../components/data-display/collapsible-section.js";
import type { ActiveRun, TaskRef } from "../components/index.js";
import { useCliName } from "../hooks/index.js";
import { usePolling, sharedDataCache } from "../hooks/index.js";
import { REPO_RUNS_SOURCE } from "./shared-sources.js";
import { useHenchRunsLiveRefresh } from "../hooks/index.js";
import type { HenchExecutionProgress } from "../hooks/index.js";
import type { NavigateTo } from "../types.js";
import { errorMessage, fmtDuration, formatTokenCount as fmtTokens } from "../utils/format.js";

// ── Types ────────────────────────────────────────────────────────────

interface RunSummary {
  id: string;
  taskId: string;
  taskTitle: string;
  /** The task's short title; list rows show it in place of the title. */
  taskShortTitle?: string;
  taskStatus?: string;
  startedAt: string;
  finishedAt?: string;
  lastActivityAt?: string;
  status: string;
  turns: number;
  summary?: string;
  error?: string;
  model: string;
  tokenUsage: {
    input: number;
    output: number;
    cacheCreationInput?: number;
    cacheReadInput?: number;
  };
  structuredSummary?: {
    counts?: {
      filesRead: number;
      filesChanged: number;
      commandsExecuted: number;
      testsRun: number;
      toolCallsTotal: number;
    };
  };
  /** Vendor active for this run (e.g. "claude", "codex"). */
  vendor?: string;
  /** The run classifier's verdict on a run that did not complete; absent on older records. */
  diagnosis?: RunVerdict;
  /** Token diagnostic status: complete, partial, or unavailable. */
  tokenDiagnosticStatus?: "complete" | "partial" | "unavailable";
  /** Invocation context: "cli" for CLI, "api" for HTTP/MCP. */
  invocationContext?: "cli" | "api";
  /** Tier of the model the run used: "light", "standard", "heavy" or "custom". */
  weight?: string;
  /** The test gate's verdict; absent when the gate did not run or left no result. */
  gate?: "passed" | "failed";
  /** Worktree this run was recorded in — present when the list was fetched with `scope=repo`. */
  worktree?: RunWorktree;
  /**
   * Set by `ndx export` when the record was published without its transcript.
   * `error` is stripped along with it, so a failed run arrives with no failure
   * text — see {@link runErrorDisplay}. Never set by the live server.
   */
  transcriptOmitted?: boolean;
}

/** Worktree annotation on a run, as GET /api/hench/runs?scope=repo returns it. */
export interface RunWorktree {
  /** Directory basename — what the chip shows. */
  name: string;
  /** Absolute path; distinct worktrees are keyed by it. */
  path: string;
  /** Checked-out branch, or null when detached. */
  branch: string | null;
}

/** Option shown in the worktree filter. */
export interface WorktreeOption {
  path: string;
  name: string;
  branch: string | null;
  /** Number of loaded runs recorded in this worktree. */
  runs: number;
}

/**
 * Distinct worktrees among the loaded runs, keyed by path, sorted by name.
 *
 * Keyed by path rather than name because two worktrees can share a basename
 * (`repo` and `.claude/worktrees/repo`); the name is only what gets shown.
 * Runs without a worktree (default-scope responses, older servers) are
 * ignored, so the filter simply does not appear for them.
 */
export function collectWorktreeOptions(runs: ReadonlyArray<{ worktree?: RunWorktree }>): WorktreeOption[] {
  const byPath = new Map<string, WorktreeOption>();
  for (const run of runs) {
    if (!run.worktree) continue;
    const existing = byPath.get(run.worktree.path);
    if (existing) {
      existing.runs++;
    } else {
      byPath.set(run.worktree.path, { ...run.worktree, runs: 1 });
    }
  }
  return Array.from(byPath.values()).sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path));
}

/** What the run detail puts under its "Error" heading, if anything. */
export interface RunErrorDisplay {
  /** True when the text is this view's own notice, not the run's failure body. */
  omitted: boolean;
  text: string;
}

/**
 * Decide what a run's Error section shows.
 *
 * A record published by `ndx export` without `--include-transcripts` has no
 * `error`: a failure body echoes whatever the agent read, so the exporter
 * strips it from both the per-run file and the `runs.json` index and stamps
 * `transcriptOmitted`. Rendering nothing would leave a failed run looking like
 * it failed for no reason, so the flag earns a neutral notice naming the flag
 * that would have published the text.
 */
export function runErrorDisplay(
  run: { status: string; error?: string; transcriptOmitted?: boolean },
  cliName: string,
): RunErrorDisplay | null {
  if (run.error) return { omitted: false, text: run.error };
  if (!run.transcriptOmitted) return null;
  if (run.status !== "failed" && run.status !== "error") return null;
  return {
    omitted: true,
    text: `The failure text was not published in this export — an error body can echo whatever the agent read. `
      + `Re-run \`${cliName} export --include-transcripts\` (or open this run in the live dashboard) to see it.`,
  };
}

interface RunDiagnosticsData {
  tokenDiagnosticStatus: "complete" | "partial" | "unavailable";
  parseMode: string;
  notes: string[];
  promptSections?: Array<{ name: string; byteLength: number }>;
  vendor?: string;
  sandbox?: string;
  approvals?: string;
}

/**
 * The session-cache decision, as `RunSessionRecord` is written by hench.
 *
 * `reason` is a bare string on both sides: the rejection codes belong to
 * hench's cache and change with its identity checks, so a dashboard that
 * enumerated them would start rendering blanks the moment one was renamed.
 */
interface RunSessionData {
  strategy: "fork" | "batch" | "cold";
  outcome: "hit" | "miss";
  reason: string;
  ageMs?: number;
  sessionId?: string;
}

export interface RunDetail extends RunSummary {
  toolCalls?: Array<{ tool: string; input?: unknown; output?: unknown }>;
  turnTokenUsage?: Array<{
    turn: number;
    input: number;
    output: number;
    cacheCreationInput?: number;
    cacheReadInput?: number;
  }>;
  /**
   * Normalized token totals. `cachedProvenance` is what keeps a missing cache
   * figure from rendering as a confident zero — see the Token Breakdown block.
   */
  tokens?: {
    input: number;
    output: number;
    cached: number;
    total: number;
    cachedProvenance?: "measured" | "estimated" | "unavailable";
  };
  /** Which session strategy ran, and whether the cache served it. */
  session?: RunSessionData;
  diagnostics?: RunDiagnosticsData;
  /** Invocation context: "cli" for CLI, "api" for HTTP/MCP. */
  invocationContext?: "cli" | "api";
  /** Files changed with git status codes (A/M/D/R/C/T). Format: "STATUS\tPATH". */
  fileChangesWithStatus?: string[];
  /** Version of the n-dx build that produced this run. Absent on older records. */
  ndxVersion?: string;
  /** Path of the CLI that launched this run. Absent on older records. */
  cliPath?: string;
}

// ── Helpers ──────────────────────────────────────────────────────────

/**
 * The run's task as its link and heading name it: the short title the served
 * PRD gives it today, else the title the run started with.
 */
function runTaskRef(run: RunSummary): TaskRef {
  return {
    id: run.taskId,
    title: run.taskTitle,
    ...(run.taskShortTitle ? { shortTitle: run.taskShortTitle } : {}),
    status: run.taskStatus ?? "pending",
  };
}

/** Every token a run spent: input, output and both cache figures. */
function totalTokensOf(usage: RunSummary["tokenUsage"]): number {
  return (usage.input ?? 0) + (usage.output ?? 0) + (usage.cacheCreationInput ?? 0) + (usage.cacheReadInput ?? 0);
}

function fmtTimestamp(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffHours = diffMs / (1000 * 60 * 60);

  // If within last 24 hours, show relative time
  if (diffHours < 1) {
    const mins = Math.floor(diffMs / (1000 * 60));
    return mins <= 0 ? "just now" : `${mins}m ago`;
  }
  if (diffHours < 24) {
    return `${Math.floor(diffHours)}h ago`;
  }
  // If within last 7 days, show day + time
  if (diffHours < 168) {
    return d.toLocaleDateString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
  }
  // Otherwise full date
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

const STATUS_CONFIG: Record<string, { icon: string; label: string; color: string }> = {
  completed: { icon: "●", label: "Completed", color: "var(--green)" },
  failed: { icon: "✕", label: "Failed", color: "var(--red)" },
  running: { icon: "◐", label: "Running", color: "var(--accent)" },
  in_progress: { icon: "◐", label: "Running", color: "var(--accent)" },
  error: { icon: "✕", label: "Error", color: "var(--red)" },
};

function getStatusConfig(status: string) {
  return STATUS_CONFIG[status] ?? { icon: "○", label: status, color: "var(--text-dim)" };
}

/** Maps a run status to the corresponding .status-badge--* CSS class. */
function getStatusBadgeClass(status: string): string {
  const map: Record<string, string> = {
    completed: "completed",
    failed: "failed",
    error: "failed",
    running: "running",
    in_progress: "running",
  };
  return map[status] ?? "pending";
}

const TOKEN_DIAG_CONFIG: Record<string, { icon: string; label: string; color: string }> = {
  complete: { icon: "●", label: "Complete", color: "var(--green)" },
  partial: { icon: "◐", label: "Partial", color: "var(--orange)" },
  unavailable: { icon: "○", label: "Unavailable", color: "var(--text-dim)" },
};

function getTokenDiagConfig(status?: string) {
  if (!status) return null;
  return TOKEN_DIAG_CONFIG[status] ?? null;
}

/**
 * Prose for a session-cache reason code, falling through to the code itself.
 *
 * Mirrors `REASON_PROSE` in `packages/hench/src/cli/session-report.ts`. The
 * duplication is deliberate — the viewer must not import from hench, which is
 * not one of web's gateways — and it is safe because both sides fall back to
 * printing the raw code, so a reason added on one side degrades to something
 * readable on the other rather than to a blank.
 */
const SESSION_REASON_PROSE: Record<string, string> = {
  cached: "reused the cached orientation",
  "chain-continued": "continued the running batch chain",
  "configured-cold": "cold spawns are configured",
  "fork-unsupported": "this CLI or provider cannot fork an orientation session",
  "identity-unavailable": "the Codex account or execution identity could not be verified",
  "identity-changed": "the checkout, policy or execution identity changed",
  "not-consulted": "no cache was consulted",
  "api-provider": "the API path holds no resumable session",
  "no-entry": "nothing was cached",
  "fresh-requested": "a fresh session was requested",
  "sourcevision-changed": "the analysis changed since it was built",
  "vendor-changed": "the vendor changed",
  "model-changed": "the model changed",
  expired: "it was past its maximum age",
  malformed: "the cache entry was unreadable",
  "no-chain": "no chain was running",
  disabled: "batching is disabled",
  unversioned: "the chain predates the current cache scheme",
  "version-changed": "the chain was written by a different cache scheme",
  "worktree-changed": "the chain belongs to another worktree",
  "ref-changed": "the chain was opened on another branch",
  "policy-changed": "the execution policy changed",
  idle: "the chain sat idle too long",
  "cap-reached": "the chain had served its full task allowance",
};

/** `3720000` → `"1h 2m"`. Whole units only — a diagnostic, not a clock. */
function fmtAge(ms: number): string {
  const totalMinutes = Math.floor(ms / 60_000);
  if (totalMinutes < 1) return "under a minute";
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}

/**
 * How the cached token figure should read.
 *
 * `unavailable` is the case this exists for: the vendor reported no cache
 * accounting, so `0` would be an assertion nobody measured. Absent provenance
 * is treated the same way — every run record written before the field existed
 * is in exactly that position.
 */
function cachedTokenDisplay(run: RunDetail): { value: string; title?: string } {
  const provenance = run.tokens?.cachedProvenance;
  const cached = run.tokens?.cached ?? 0;
  if (provenance === "unavailable" || provenance === undefined) {
    return {
      value: "—",
      title: "This vendor reported no cache accounting for this run. The figure is unknown, not zero.",
    };
  }
  return {
    value: fmtTokens(cached),
    title: provenance === "estimated" ? "Estimated, not reported by the vendor." : undefined,
  };
}

function fmtBytes(n: number): string {
  if (n >= 1_048_576) return `${(n / 1_048_576).toFixed(1)} MB`;
  if (n >= 1_024) return `${(n / 1_024).toFixed(1)} KB`;
  return `${n} B`;
}

const STALE_THRESHOLD_MS = 5 * 60 * 1000;

function isStaleRun(run: RunSummary): boolean {
  if (run.status !== "running") return false;
  if (!run.lastActivityAt) return true; // Legacy run without timestamp
  return Date.now() - new Date(run.lastActivityAt).getTime() > STALE_THRESHOLD_MS;
}

// ── File change classification ───────────────────────────────────────

/** Rex's state directory, in both layouts, as a path fragment. */
const PRD_DIR_PREFIXES = stateDirPrefixes(REX_STATE_DIRS);

type FileCategory = "code" | "docs" | "config" | "metadata" | "test" | "other";

interface FileChangeEntry {
  status: string;
  path: string;
  category: FileCategory;
}

function classifyFilePath(filePath: string): FileCategory {
  // Metadata (PRD-related). Matched as a substring rather than a prefix
  // because a run can touch a nested project's tree, and both layouts are
  // accepted because the path comes from a run record rather than a resolver.
  if (PRD_DIR_PREFIXES.some((prefix) => filePath.includes(prefix)) || filePath === "prd.json") {
    return "metadata";
  }

  // Tests (path or extension)
  if (filePath.includes(".test.") || filePath.includes(".spec.") ||
      filePath.includes("/__tests__/") || filePath.includes("/tests/")) {
    return "test";
  }

  // Documentation
  if (/\.(md|mdx|txt|rst)$/.test(filePath)) return "docs";

  // Config files
  if (/\.(json|yaml|yml|toml|ini|env)$/.test(filePath) ||
      filePath.endsWith(".config.js") || filePath.endsWith(".config.ts")) {
    return "config";
  }

  // Everything else is code
  if (/\.(ts|tsx|js|jsx|py|go|rs|java|c|cpp|h|java|rb|php|swift|kt)$/.test(filePath)) {
    return "code";
  }

  return "other";
}

function parseFileChanges(fileChangesWithStatus?: string[]): FileChangeEntry[] {
  if (!fileChangesWithStatus || !Array.isArray(fileChangesWithStatus)) return [];

  return fileChangesWithStatus
    .map((entry) => {
      const [status, ...pathParts] = entry.split("\t");
      const path = pathParts.join("\t");
      return {
        status: status || "?",
        path: path || "(unknown)",
        category: classifyFilePath(path),
      };
    });
}

function getChangeClassification(changes: FileChangeEntry[]): { label: string; color: string } {
  if (changes.length === 0) return { label: "no changes", color: "var(--text-dim)" };

  const categories = new Set(changes.map((c) => c.category));

  // If only one non-test category, use that
  const nonTestCategories = Array.from(categories).filter((c) => c !== "test");
  if (nonTestCategories.length === 1) {
    const cat = nonTestCategories[0];
    if (cat === "code") return { label: "code", color: "var(--brand-teal)" };
    if (cat === "docs") return { label: "docs", color: "var(--brand-purple)" };
    if (cat === "config") return { label: "config", color: "var(--orange)" };
    if (cat === "metadata") return { label: "metadata", color: "var(--text-dim)" };
  }

  // Multiple categories = mixed
  return { label: "mixed", color: "var(--orange)" };
}

function getStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    A: "Added",
    M: "Modified",
    D: "Deleted",
    R: "Renamed",
    C: "Copied",
    T: "Type Changed",
  };
  return labels[status] || status;
}

function getStatusColor(status: string): string {
  const colors: Record<string, string> = {
    A: "var(--green)",
    M: "var(--orange)",
    D: "var(--red)",
    R: "var(--text-dim)",
    C: "var(--text-dim)",
    T: "var(--orange)",
  };
  return colors[status] || "var(--text-dim)";
}

// ── Sub-components ───────────────────────────────────────────────────

/** Aggregate metrics shown above the runs list. */
function RunMetrics({ runs }: { runs: RunSummary[] }) {
  const totalRuns = runs.length;
  const completed = runs.filter((r) => r.status === "completed").length;
  const failed = runs.filter((r) => r.status === "failed" || r.status === "error").length;

  const totalTokens = runs.reduce((sum, r) => sum + totalTokensOf(r.tokenUsage), 0);

  const totalTurns = runs.reduce((sum, r) => sum + (r.turns ?? 0), 0);

  return h("div", { class: "overview-metrics hench-metrics" },
    h(MetricCard, { value: totalRuns, label: "Total Runs" }),
    h(MetricCard, {
      value: completed,
      label: "Succeeded",
      color: "var(--green)",
    }),
    failed > 0
      ? h(MetricCard, {
          value: failed,
          label: "Failed",
          color: "var(--red)",
        })
      : null,
    h(MetricCard, {
      value: totalTurns,
      label: "Total Turns",
      color: "var(--brand-purple)",
    }),
    h(MetricCard, {
      value: fmtTokens(totalTokens),
      label: "Total Tokens",
      color: "var(--brand-teal)",
    }),
  );
}

/** Individual run card in the list. */
function RunCard({ run, isSelected, isHighlighted, isNewestOfTask, showWorktree, onClick, navigateTo, cardRef }: {
  run: RunSummary;
  isSelected: boolean;
  isHighlighted?: boolean;
  /** The task's newest run: the one Diagnose in Sidecar reads. */
  isNewestOfTask?: boolean;
  /** Render the worktree chip. Off when every loaded run is from one worktree — the chip would say the same thing on every card. */
  showWorktree?: boolean;
  onClick: () => void;
  navigateTo?: NavigateTo;
  cardRef?: (el: HTMLDivElement | null) => void;
}) {
  const status = getStatusConfig(run.status);
  const stale = isStaleRun(run);
  const totalTokens = totalTokensOf(run.tokenUsage);

  const counts = run.structuredSummary?.counts;

  return h("div", {
    ref: cardRef,
    class: `hench-run-card${isSelected ? " selected" : ""}${run.status === "failed" || run.status === "error" ? " failed" : ""}${stale ? " stale" : ""}${isHighlighted ? " hench-run-highlighted" : ""}`,
    onClick,
    role: "button",
    tabIndex: 0,
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onClick();
      }
    },
  },
    // Top row: status + task link + timestamp
    h("div", { class: "hench-run-header" },
      h("span", {
        class: `status-badge status-badge--${getStatusBadgeClass(run.status)}`,
        "aria-label": status.label,
      },
        h("span", { "aria-hidden": "true" }, status.icon),
        " ",
        status.label,
      ),
      navigateTo && run.taskId
        ? h(RexTaskLink, {
            task: runTaskRef(run),
            navigateTo,
            compact: true,
            showStatus: false,
            class: "hench-run-task-link",
          })
        : h("span", { class: "hench-run-title", title: titleTooltip(runTaskRef(run)) }, displayTitle(runTaskRef(run))),
      h("span", { class: "hench-run-time" }, fmtTimestamp(run.startedAt)),
    ),

    // Bottom row: metadata chips
    h("div", { class: "hench-run-meta" },
      isFailedRun(run.status) ? h(RunVerdictChip, { diagnosis: run.diagnosis }) : null,
      isFailedRun(run.status) && isNewestOfTask && run.taskId
        ? h(DiagnoseInSidecarButton, { taskId: run.taskId })
        : null,
      h("span", { class: "hench-run-chip" }, fmtDuration(run.startedAt, run.finishedAt)),
      h("span", { class: "hench-run-chip" }, `${run.turns} turns`),
      h("span", { class: "hench-run-chip" }, fmtTokens(totalTokens) + " tokens"),
      h("span", { class: `hench-run-model hench-run-model-${run.model}` }, run.model),
      run.vendor
        ? h("span", { class: `hench-run-vendor hench-run-vendor-${run.vendor}` }, run.vendor)
        : null,
      (() => {
        const diag = getTokenDiagConfig(run.tokenDiagnosticStatus);
        return diag
          ? h("span", {
              class: `hench-run-token-diag hench-run-token-diag-${run.tokenDiagnosticStatus}`,
              title: `Token data: ${diag.label}`,
            }, `${diag.icon} ${diag.label}`)
          : null;
      })(),
      counts && counts.filesChanged > 0
        ? h("span", { class: "hench-run-chip" },
            `${counts.filesChanged} file${counts.filesChanged === 1 ? "" : "s"} changed`,
          )
        : null,
      run.lastActivityAt && run.status === "running"
        ? h("span", { class: "hench-run-chip" }, `Active ${fmtTimestamp(run.lastActivityAt)}`)
        : null,
      stale
        ? h("span", { class: "hench-run-chip hench-run-chip-warning" }, "Possibly stuck")
        : null,
      showWorktree && run.worktree
        ? h("span", {
            class: "hench-run-chip hench-run-chip-mono",
            title: run.worktree.branch ? `${run.worktree.path} · ${run.worktree.branch}` : run.worktree.path,
          }, run.worktree.name)
        : null,
    ),
  );
}

/** File changes list with collapsible details. */
function FileChangesList({ fileChangesWithStatus }: { fileChangesWithStatus?: string[] }) {
  const changes = parseFileChanges(fileChangesWithStatus);
  if (changes.length === 0) {
    return h("div", { class: "hench-no-changes-message" }, "No changes");
  }

  const classification = getChangeClassification(changes);

  return h("div", { class: "hench-detail-section" },
    h("div", { class: "hench-file-changes-header" },
      h("h3", null, "Files Changed"),
      h("span", { class: `hench-change-classification hench-change-classification-${classification.label.replace(" ", "-")}`, style: `color: ${classification.color}` },
        `${classification.label}`,
      ),
    ),
    h(CollapsibleSection, {
      title: `${changes.length} file${changes.length === 1 ? "" : "s"}`,
      count: changes.length,
      threshold: 8,
      storageKey: "hench-file-changes-expanded",
      children: changes.map((change) =>
        h("div", { class: "hench-file-change-item", key: change.path },
          h("span", { class: "hench-file-status", style: `color: ${getStatusColor(change.status)}`, title: getStatusLabel(change.status) },
            change.status,
          ),
          h("span", { class: "hench-file-path" }, change.path),
          h("span", { class: "hench-file-action" }, getStatusLabel(change.status)),
        ),
      ),
    }),
  );
}

/** Detail panel for the selected run. */
export function RunDetailView({ run, onBack, navigateTo }: { run: RunDetail; onBack: () => void; navigateTo?: NavigateTo }) {
  const status = getStatusConfig(run.status);
  const cliName = useCliName();
  const errorDisplay = runErrorDisplay(run, cliName);
  const totalTokens = totalTokensOf(run.tokenUsage);
  const counts = run.structuredSummary?.counts;

  return h("div", { class: "hench-run-detail" },
    // Back button + header
    h("div", { class: "hench-detail-header" },
      h("div", { class: "hench-detail-header-top" },
        h("button", {
          class: "hench-back-btn",
          onClick: onBack,
          "aria-label": "Back to runs list",
        }, "\u2190 Back"),
        h(CopyLinkButton, { path: `/hench-runs/${run.id}`, compact: true }),
      ),
      h("div", { class: "hench-detail-title-row" },
        h("span", {
          class: `status-badge status-badge--${getStatusBadgeClass(run.status)} hench-detail-status-badge`,
          "aria-label": status.label,
        },
          h("span", { "aria-hidden": "true" }, status.icon),
          " ",
          status.label,
        ),
        h("h2", { title: titleTooltip(runTaskRef(run)) }, displayTitle(runTaskRef(run))),
      ),
    ),

    // Rex Task link — bidirectional navigation
    run.taskId
      ? h("div", { class: "hench-detail-section hench-detail-task-section" },
          h("h3", null, "Rex Task"),
          h("div", { class: "hench-detail-task-card" },
            h(RexTaskLink, {
              task: runTaskRef(run),
              navigateTo,
              showStatus: true,
              showLevel: false,
            }),
            h("div", { class: "hench-detail-task-id" }, run.taskId),
          ),
        )
      : null,

    // Info grid
    h("div", { class: "hench-detail-info" },
      h("div", { class: "hench-info-row" },
        h("span", { class: "hench-info-label" }, "Status"),
        h("span", { class: "hench-info-value", style: `color: ${status.color}` }, status.label),
      ),
      h("div", { class: "hench-info-row" },
        h("span", { class: "hench-info-label" }, "Started"),
        h("span", { class: "hench-info-value" }, new Date(run.startedAt).toLocaleString()),
      ),
      run.finishedAt
        ? h("div", { class: "hench-info-row" },
            h("span", { class: "hench-info-label" }, "Duration"),
            h("span", { class: "hench-info-value" }, fmtDuration(run.startedAt, run.finishedAt)),
          )
        : null,
      h("div", { class: "hench-info-row" },
        h("span", { class: "hench-info-label" }, "Model"),
        h("span", { class: "hench-info-value" }, run.model),
      ),
      run.invocationContext
        ? h("div", { class: "hench-info-row" },
            h("span", { class: "hench-info-label" }, "Invocation"),
            h("span", {
              class: `hench-info-value hench-info-invocation hench-info-invocation-${run.invocationContext}`,
            }, run.invocationContext === "cli" ? "CLI" : "API"),
          )
        : null,
      h("div", { class: "hench-info-row" },
        h("span", { class: "hench-info-label" }, "Turns"),
        h("span", { class: "hench-info-value" }, String(run.turns)),
      ),
      h("div", { class: "hench-info-row" },
        h("span", { class: "hench-info-label" }, "Tokens"),
        h("span", { class: "hench-info-value" }, fmtTokens(totalTokens)),
      ),
      h("div", { class: "hench-info-row" },
        h("span", { class: "hench-info-label" }, "Run ID"),
        h("span", { class: "hench-info-value hench-info-mono" }, run.id),
      ),
      // Which n-dx produced this run. Both are absent on records written before
      // the fields existed, and on installs where the manifest was unreadable.
      run.ndxVersion
        ? h("div", { class: "hench-info-row" },
            h("span", { class: "hench-info-label" }, "n-dx Version"),
            h("span", { class: "hench-info-value hench-info-mono" }, run.ndxVersion),
          )
        : null,
      run.cliPath
        ? h("div", { class: "hench-info-row" },
            h("span", { class: "hench-info-label" }, "CLI Path"),
            h("span", { class: "hench-info-value hench-info-mono", title: run.cliPath }, run.cliPath),
          )
        : null,
    ),

    // Activity counts
    counts
      ? h("div", { class: "hench-detail-section" },
          h("h3", null, "Activity"),
          h("div", { class: "hench-activity-grid" },
            counts.filesRead > 0
              ? h("div", { class: "hench-activity-item" },
                  h("span", { class: "hench-activity-val" }, String(counts.filesRead)),
                  h("span", { class: "hench-activity-label" }, "Files Read"),
                )
              : null,
            counts.filesChanged > 0
              ? h("div", { class: "hench-activity-item" },
                  h("span", { class: "hench-activity-val" }, String(counts.filesChanged)),
                  h("span", { class: "hench-activity-label" }, "Files Changed"),
                )
              : null,
            counts.commandsExecuted > 0
              ? h("div", { class: "hench-activity-item" },
                  h("span", { class: "hench-activity-val" }, String(counts.commandsExecuted)),
                  h("span", { class: "hench-activity-label" }, "Commands"),
                )
              : null,
            counts.testsRun > 0
              ? h("div", { class: "hench-activity-item" },
                  h("span", { class: "hench-activity-val" }, String(counts.testsRun)),
                  h("span", { class: "hench-activity-label" }, "Tests Run"),
                )
              : null,
            counts.toolCallsTotal > 0
              ? h("div", { class: "hench-activity-item" },
                  h("span", { class: "hench-activity-val" }, String(counts.toolCallsTotal)),
                  h("span", { class: "hench-activity-label" }, "Tool Calls"),
                )
              : null,
          ),
        )
      : null,

    // File changes details
    run.fileChangesWithStatus || (counts && counts.filesChanged === 0)
      ? h(FileChangesList, { fileChangesWithStatus: run.fileChangesWithStatus })
      : null,

    // Token breakdown
    h("div", { class: "hench-detail-section" },
      h("h3", null, "Token Breakdown"),
      h("div", { class: "hench-token-grid" },
        h("div", { class: "hench-token-item" },
          h("span", { class: "hench-token-val" }, fmtTokens(run.tokenUsage.input ?? 0)),
          h("span", { class: "hench-token-label" }, "Input"),
        ),
        h("div", { class: "hench-token-item" },
          h("span", { class: "hench-token-val" }, fmtTokens(run.tokenUsage.output ?? 0)),
          h("span", { class: "hench-token-label" }, "Output"),
        ),
        run.tokenUsage.cacheCreationInput
          ? h("div", { class: "hench-token-item" },
              h("span", { class: "hench-token-val" }, fmtTokens(run.tokenUsage.cacheCreationInput)),
              h("span", { class: "hench-token-label" }, "Cache Write"),
            )
          : null,
        run.tokenUsage.cacheReadInput
          ? h("div", { class: "hench-token-item" },
              h("span", { class: "hench-token-val" }, fmtTokens(run.tokenUsage.cacheReadInput)),
              h("span", { class: "hench-token-label" }, "Cache Read"),
            )
          : null,
        // Always rendered, unlike the two halves above: the whole point is that
        // a run with no cache figure has to say so rather than show nothing and
        // let the reader conclude it cached nothing.
        (() => {
          const cached = cachedTokenDisplay(run);
          return h("div", {
            class: "hench-token-item",
            ...(cached.title ? { title: cached.title } : {}),
          },
            h("span", { class: "hench-token-val" }, cached.value),
            h("span", { class: "hench-token-label" }, "Cached Total"),
          );
        })(),
      ),
    ),

    // Session strategy — what the cache was asked for, and what it answered.
    run.session
      ? h("div", { class: "hench-detail-section" },
          h("h3", null, "Session"),
          h("div", { class: "hench-diagnostics-grid" },
            h("div", { class: "hench-diag-item" },
              h("span", { class: "hench-diag-label" }, "Strategy"),
              h("span", { class: "hench-diag-value" }, run.session.strategy),
            ),
            h("div", { class: "hench-diag-item" },
              h("span", { class: "hench-diag-label" }, "Cache"),
              h("span", {
                class: `hench-diag-value hench-session-outcome hench-session-outcome-${run.session.outcome}`,
              }, run.session.outcome === "hit" ? "● Hit" : "○ Miss"),
            ),
            h("div", { class: "hench-diag-item" },
              h("span", { class: "hench-diag-label" }, "Reason"),
              h("span", { class: "hench-diag-value" },
                SESSION_REASON_PROSE[run.session.reason] ?? run.session.reason,
              ),
            ),
            run.session.ageMs !== undefined
              ? h("div", { class: "hench-diag-item" },
                  h("span", { class: "hench-diag-label" }, "Session Age"),
                  h("span", { class: "hench-diag-value" }, fmtAge(run.session.ageMs)),
                )
              : null,
            run.session.sessionId
              ? h("div", { class: "hench-diag-item" },
                  h("span", { class: "hench-diag-label" }, "Reused"),
                  h("span", { class: "hench-diag-value hench-diag-mono" },
                    run.session.sessionId.slice(0, 8),
                  ),
                )
              : null,
          ),
        )
      : null,

    // Vendor Diagnostics
    run.diagnostics
      ? h("div", { class: "hench-detail-section" },
          h("h3", null, "Vendor Diagnostics"),
          h("div", { class: "hench-diagnostics-grid" },
            run.diagnostics.vendor
              ? h("div", { class: "hench-diag-item" },
                  h("span", { class: "hench-diag-label" }, "Vendor"),
                  h("span", { class: `hench-diag-value hench-diag-vendor hench-diag-vendor-${run.diagnostics.vendor}` },
                    run.diagnostics.vendor,
                  ),
                )
              : null,
            h("div", { class: "hench-diag-item" },
              h("span", { class: "hench-diag-label" }, "Token Status"),
              (() => {
                const diag = getTokenDiagConfig(run.diagnostics.tokenDiagnosticStatus);
                return diag
                  ? h("span", {
                      class: `hench-diag-value hench-diag-token-status hench-diag-token-status-${run.diagnostics.tokenDiagnosticStatus}`,
                    }, `${diag.icon} ${diag.label}`)
                  : h("span", { class: "hench-diag-value" }, "—");
              })(),
            ),
            h("div", { class: "hench-diag-item" },
              h("span", { class: "hench-diag-label" }, "Parse Mode"),
              h("span", { class: "hench-diag-value hench-diag-mono" }, run.diagnostics.parseMode),
            ),
            run.diagnostics.sandbox
              ? h("div", { class: "hench-diag-item" },
                  h("span", { class: "hench-diag-label" }, "Sandbox"),
                  h("span", { class: "hench-diag-value" }, run.diagnostics.sandbox),
                )
              : null,
            run.diagnostics.approvals
              ? h("div", { class: "hench-diag-item" },
                  h("span", { class: "hench-diag-label" }, "Approvals"),
                  h("span", { class: "hench-diag-value" }, run.diagnostics.approvals),
                )
              : null,
          ),
          // Diagnostic notes
          run.diagnostics.notes && run.diagnostics.notes.length > 0
            ? h("div", { class: "hench-diag-notes" },
                h("span", { class: "hench-diag-notes-label" }, "Notes"),
                h("ul", { class: "hench-diag-notes-list" },
                  run.diagnostics.notes.map((note, i) =>
                    h("li", { key: i }, note),
                  ),
                ),
              )
            : null,
          // Prompt sections
          run.diagnostics.promptSections && run.diagnostics.promptSections.length > 0
            ? h("div", { class: "hench-diag-prompt-sections" },
                h("span", { class: "hench-diag-prompt-label" }, "Prompt Sections"),
                h("div", { class: "hench-diag-prompt-grid" },
                  run.diagnostics.promptSections.map((section, i) =>
                    h("div", { key: i, class: "hench-diag-prompt-item" },
                      h("span", { class: "hench-diag-prompt-name" }, section.name),
                      h("span", { class: "hench-diag-prompt-size" }, fmtBytes(section.byteLength)),
                    ),
                  ),
                ),
              )
            : null,
        )
      : null,

    // Error message — or, for an export without transcripts, why it is missing.
    errorDisplay
      ? h("div", { class: "hench-detail-section" },
          h("h3", null, "Error"),
          errorDisplay.omitted
            ? h("p", { class: "hench-error-omitted" }, errorDisplay.text)
            : h("pre", { class: "hench-error-box" }, errorDisplay.text),
        )
      : null,

    // Summary (markdown text rendered as plain text for now)
    run.summary
      ? h("div", { class: "hench-detail-section" },
          h("h3", null, "Summary"),
          h("pre", { class: "hench-summary-box" }, run.summary),
        )
      : null,

    // Mark as stuck button — only for running runs
    run.status === "running"
      ? h("div", { class: "hench-detail-section" },
          h("h3", null, "Actions"),
          h("div", { class: "hench-detail-actions" },
            h("button", {
              class: "btn btn-danger",
              onClick: async () => {
                try {
                  const resp = await fetch(`/api/hench/runs/${run.id}/mark-stuck`, { method: "POST" });
                  if (resp.ok) {
                    onBack(); // Return to list, which will re-fetch
                  }
                } catch {
                  // Silently fail — user can retry
                }
              },
            }, "Mark as Stuck"),
            run.lastActivityAt
              ? h("span", { class: "hench-detail-activity" },
                  `Last activity: ${new Date(run.lastActivityAt).toLocaleString()}`,
                )
              : h("span", { class: "hench-detail-activity hench-detail-activity-unknown" },
                  "No activity timestamp (legacy run)",
                ),
          ),
        )
      : null,
  );
}

// ── Main view ────────────────────────────────────────────────────────

export interface HenchRunsViewProps {
  navigateTo?: NavigateTo;
  /** When set, auto-select this run on mount (from deep-link URL). */
  initialRunId?: string | null;
}

/**
 * Vendor token-accuracy check (`hench validate-tokens`).
 *
 * Lives here because per-run token diagnostics are already on this page — this
 * verifies the vendor's reported numbers are trustworthy.
 */
function ValidateTokensTrigger() {
  const [state, setState] = useState<"idle" | "running" | "done" | "error">("idle");
  const [output, setOutput] = useState<string | null>(null);

  const run = useCallback(async () => {
    setState("running");
    setOutput(null);
    try {
      const res = await fetch("/api/commands/validate-tokens", { method: "POST" });
      const body = await res.json() as { ok?: boolean; error?: string; output?: string };
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setOutput(body.output ?? "Token reporting verified.");
      setState("done");
    } catch (err) {
      setOutput(errorMessage(err));
      setState("error");
    }
  }, []);

  return h("div", { class: "hench-validate-tokens" },
    h("button", {
      class: "cmd-inline-trigger",
      onClick: run,
      disabled: state === "running",
      title: "Verify that the vendor reports token usage accurately",
    }, state === "running" ? "Validating\u2026" : "Validate token reporting"),
    output
      ? h("pre", {
          class: `cmd-result-output${state === "error" ? " cmd-inline-result-err" : ""}`,
          role: state === "error" ? "alert" : "status",
        }, output)
      : null,
  );
}

/** Minimal shape of GET /api/rex/dashboard's `nextTask`, used only for the empty-state "Start" prompt. */
interface NextTaskInfo {
  id: string;
  title: string;
  status: string;
  itemType: string;
  priority?: string;
}

/** The dismissible banner for a run link that could not be opened; null when there is no error. */
function deepLinkErrorBanner(message: string | null, onDismiss: () => void) {
  return message
    ? h("div", { class: "hench-deep-link-error", role: "alert" },
        h("span", null, message),
        h("button", {
          class: "hench-deep-link-error-dismiss",
          onClick: onDismiss,
          "aria-label": "Dismiss",
        }, h(ActionIcon, { name: "close" })),
      )
    : null;
}

export function HenchRunsView({ navigateTo, initialRunId }: HenchRunsViewProps = {}) {
  const cliName = useCliName();
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [runDetail, setRunDetail] = useState<RunDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [vendorFilter, setVendorFilter] = useState<string>("all");
  const [modelFilter, setModelFilter] = useState<string>("all");
  /** Worktree path, or "all". */
  const [worktreeFilter, setWorktreeFilter] = useState<string>("all");
  const [deepLinkError, setDeepLinkError] = useState<string | null>(null);
  /** Tracks the run ID that was deep-linked to, for highlight animation. */
  const [highlightedRunId, setHighlightedRunId] = useState<string | null>(null);
  /** Whether the initial deep-link has been consumed. */
  const deepLinkConsumedRef = useRef(false);

  // ── ARIA live region state ────────────────────────────────────────────
  /** Polite announcements: task start / completion. Throttled to ≤1 per 3s. */
  const [politeMsg, setPoliteMsg] = useState("");
  /** Assertive announcements: run failures and connection errors. */
  const [assertiveMsg, setAssertiveMsg] = useState("");
  /** Tracks previous status per run ID to detect transitions. */
  const prevRunStatusesRef = useRef<Map<string, string>>(new Map());
  /** Tracks the last polite announcement timestamp for throttling. */
  const lastPoliteTimeRef = useRef(0);
  /** Set to true after the first runs array is received; skips initial-load churn. */
  const seenFirstRunsRef = useRef(false);
  const POLITE_THROTTLE_MS = 3000;

  // Fetch the runs list
  // scope=repo: runs from every worktree of the repository. One cached fetch
  // shared with the Tune tile's outcomes (shared-sources.ts): opening the view
  // reuses an unchanged answer; the poll and live refresh ask the server, and
  // what they read reaches that tile too.
  const loadRuns = useCallback(async (force: boolean) => {
    try {
      const json = await sharedDataCache.load(REPO_RUNS_SOURCE, { force });
      setRuns((json.runs ?? []) as RunSummary[]);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);
  const fetchRuns = useCallback(() => loadRuns(true), [loadRuns]);

  useEffect(() => {
    loadRuns(false).then(() => setLoading(false));
  }, [loadRuns]);

  // Visibility-aware polling via polling manager
  usePolling("hench-runs", fetchRuns, 10_000);

  // Live execution feedback for the empty state (see below): tracks the
  // most recent hench:task-execution-progress broadcast for the task we
  // just started. If the agent process fails before its first `saveRun`
  // call (unreachable LLM vendor, auth error, etc.), no run file is ever
  // written — `fetchRuns()` alone would leave this view stuck on "No runs
  // yet" forever with zero indication anything happened.
  const [liveProgress, setLiveProgress] = useState<HenchExecutionProgress | null>(null);
  const liveGate = liveProgress?.status === "failed" ? sandboxGateOf({ sandboxGate: liveProgress.sandboxGate }) : null;
  /** Set once a run stopped on changed config has had its change accepted from here. */
  const [acceptedConfig, setAcceptedConfig] = useState<string | null>(null);
  const onExecutionProgress = useCallback((state: HenchExecutionProgress) => {
    setLiveProgress(state);
    setAcceptedConfig(null);
  }, []);

  // Instant refresh when a run is created/updated on disk, rather than
  // waiting for the next poll tick — closes the gap between clicking
  // "Start Working" and the newly-spawned run actually appearing.
  useHenchRunsLiveRefresh(fetchRuns, onExecutionProgress);

  // Once a run shows up in the persisted list, the full view (with its own
  // ActiveTasksPanel) takes over live status — drop the empty-state overlay.
  useEffect(() => {
    if (runs.length > 0) setLiveProgress(null);
  }, [runs.length]);

  // ── Next-task lookup for the empty state ──────────────────────────────
  // Once there are no runs at all, this view previously just told the
  // operator to run `${cliName} work` in a terminal. Fetched once (not on
  // the poll interval) since it's only shown pre-first-run — as soon as a
  // run exists, `runs.length > 0` and this becomes irrelevant.
  const [nextTask, setNextTask] = useState<NextTaskInfo | null>(null);
  const nextTaskFetchedRef = useRef(false);

  useEffect(() => {
    if (loading || runs.length > 0 || nextTaskFetchedRef.current) return;
    nextTaskFetchedRef.current = true;
    fetch("/api/rex/dashboard")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setNextTask(data?.nextTask ?? null))
      .catch(() => setNextTask(null));
  }, [loading, runs.length]);

  // Detect run state transitions for ARIA live region announcements
  useEffect(() => {
    const prev = prevRunStatusesRef.current;

    if (!seenFirstRunsRef.current) {
      // First run data: populate the baseline without announcing.
      seenFirstRunsRef.current = true;
      const next = new Map<string, string>();
      for (const r of runs) next.set(r.id, r.status);
      prevRunStatusesRef.current = next;
      return;
    }

    const politeItems: string[] = [];
    const assertiveItems: string[] = [];
    const next = new Map<string, string>();

    for (const run of runs) {
      next.set(run.id, run.status);
      const prevStatus = prev.get(run.id);

      if (prevStatus === run.status) continue;

      if (!prevStatus && (run.status === "running" || run.status === "in_progress")) {
        // Newly appeared running task
        politeItems.push(`Task "${run.taskTitle}" started`);
      } else if (prevStatus && run.status === "completed") {
        politeItems.push(`Task "${run.taskTitle}" completed`);
      } else if (prevStatus && (run.status === "failed" || run.status === "error")) {
        assertiveItems.push(`Task "${run.taskTitle}" failed`);
      }
    }

    prevRunStatusesRef.current = next;

    if (assertiveItems.length > 0) {
      setAssertiveMsg(assertiveItems.join(". "));
    }

    if (politeItems.length > 0) {
      const now = Date.now();
      if (now - lastPoliteTimeRef.current >= POLITE_THROTTLE_MS) {
        lastPoliteTimeRef.current = now;
        setPoliteMsg(politeItems.join(". "));
      }
    }
  }, [runs]);

  // Deep-link: auto-select the target run once runs are loaded
  useEffect(() => {
    if (deepLinkConsumedRef.current || !initialRunId || loading || runs.length === 0) return;
    deepLinkConsumedRef.current = true;

    const targetExists = runs.some((r) => r.id === initialRunId);
    if (!targetExists) {
      setDeepLinkError(`Run "${initialRunId}" not found`);
      // Clean URL back to /hench-runs
      replaceAppHistory(
        { view: "hench-runs", file: null, zone: null, runId: null },
        "/hench-runs",
      );
      return;
    }

    // Auto-select and fetch detail
    setSelectedRunId(initialRunId);
    setHighlightedRunId(initialRunId);
    fetchDetail(initialRunId);

    // Clear highlight after animation completes
    const timer = setTimeout(() => setHighlightedRunId(null), 3000);
    return () => clearTimeout(timer);
  }, [initialRunId, loading, runs]);

  // Fetch detail for a specific run
  const fetchDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    try {
      // The run may live in another worktree's .hench/runs — same scope as the list.
      const res = await fetch(`/api/hench/runs/${id}?scope=repo`);
      if (!res.ok) {
        setRunDetail(null);
        if (id === initialRunId) {
          setDeepLinkError(`Failed to load run details (${res.status})`);
        }
        return;
      }
      const json = await res.json();
      setRunDetail(json);
    } catch {
      setRunDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }, [initialRunId]);

  const handleSelectRun = useCallback((id: string) => {
    setDeepLinkError(null);
    if (selectedRunId === id) {
      // Toggle off — update URL to remove run ID
      setSelectedRunId(null);
      setRunDetail(null);
      replaceAppHistory(
        { view: "hench-runs", file: null, zone: null, runId: null },
        "/hench-runs",
      );
    } else {
      setSelectedRunId(id);
      fetchDetail(id);
      // Update URL to include run ID for shareability
      replaceAppHistory(
        { view: "hench-runs", file: null, zone: null, runId: id },
        `/hench-runs/${id}`,
      );
    }
  }, [selectedRunId, fetchDetail]);

  const handleBack = useCallback(() => {
    setSelectedRunId(null);
    setRunDetail(null);
    setDeepLinkError(null);
    // Clean URL back to /hench-runs
    replaceAppHistory(
      { view: "hench-runs", file: null, zone: null, runId: null },
      "/hench-runs",
    );
  }, []);

  // Filter runs by status, vendor, and model
  const filteredRuns = useMemo(() => {
    return runs.filter((r) => {
      // Status filter
      if (statusFilter !== "all") {
        if (statusFilter === "failed") {
          if (r.status !== "failed" && r.status !== "error") return false;
        } else if (r.status !== statusFilter) {
          return false;
        }
      }
      // Vendor filter
      if (vendorFilter !== "all") {
        if ((r.vendor ?? "unknown") !== vendorFilter) return false;
      }
      // Model filter
      if (modelFilter !== "all") {
        if (r.model !== modelFilter) return false;
      }
      // Worktree filter
      if (worktreeFilter !== "all") {
        if (r.worktree?.path !== worktreeFilter) return false;
      }
      return true;
    });
  }, [runs, statusFilter, vendorFilter, modelFilter, worktreeFilter]);

  // Status counts for the filter buttons
  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: runs.length, completed: 0, failed: 0, running: 0 };
    for (const r of runs) {
      if (r.status === "completed") counts.completed++;
      else if (r.status === "failed" || r.status === "error") counts.failed++;
      else if (r.status === "running" || r.status === "in_progress") counts.running++;
    }
    return counts;
  }, [runs]);

  // Unique vendors and models for filter dropdowns
  const uniqueVendors = useMemo(() => {
    const vendors = new Set<string>();
    for (const r of runs) vendors.add(r.vendor ?? "unknown");
    return Array.from(vendors).sort();
  }, [runs]);

  const uniqueModels = useMemo(() => {
    const models = new Set<string>();
    for (const r of runs) models.add(r.model);
    return Array.from(models).sort();
  }, [runs]);

  const worktreeOptions = useMemo(() => collectWorktreeOptions(runs), [runs]);
  const multipleWorktrees = worktreeOptions.length > 1;
  // Over every loaded run, not the filtered list, so a filter never promotes an older run.
  const newestIds = useMemo(() => newestRunIds(runs), [runs]);

  // Scroll the deep-linked run card into view when it renders
  const scrolledRef = useRef(false);
  const deepLinkCardRef = useCallback((el: HTMLDivElement | null) => {
    if (el && !scrolledRef.current) {
      scrolledRef.current = true;
      // Defer so the DOM has settled
      requestAnimationFrame(() => {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    }
  }, []);

  // Extract running runs for the active tasks panel
  const activeRuns: ActiveRun[] = useMemo(() => {
    return runs
      .filter((r) => r.status === "running" || r.status === "in_progress")
      .map((r) => ({
        id: r.id,
        taskId: r.taskId,
        taskTitle: r.taskTitle,
        taskShortTitle: r.taskShortTitle,
        taskStatus: r.taskStatus,
        startedAt: r.startedAt,
        lastActivityAt: r.lastActivityAt,
        status: r.status,
        turns: r.turns,
        model: r.model,
      }));
  }, [runs]);

  // ── Loading state ──
  if (loading) {
    return h("div", { class: "loading", role: "status", "aria-live": "polite" }, "Loading execution history...");
  }

  // ── Error state ──
  if (error) {
    return h("div", { role: "alert", class: "prd-empty" },
      h("p", null, error),
      h("button", { class: "btn", onClick: fetchRuns }, "Retry"),
    );
  }

  // ── Empty state ──
  if (runs.length === 0) {
    return h("div", { class: "hench-runs-container" },
      h("div", { class: "hench-runs-header" },
        h(BrandedHeader, { product: "hench", title: "Hench", class: "branded-header-hench" }),
        h("h2", null, "Execution History"),
        h(ValidateTokensTrigger, null),
      ),
      deepLinkErrorBanner(deepLinkError, () => setDeepLinkError(null)),
      h("div", { class: "hench-empty" },
        h("div", { class: "hench-empty-icon" }, "▶"),
        h("p", null, "No runs yet."),
        nextTask
          ? h("div", { class: "hench-empty-next-task" },
              h("p", { class: "hench-empty-hint" }, "Next up:"),
              h(RexTaskLink, {
                task: {
                  id: nextTask.id, title: nextTask.title,
                  status: nextTask.status, itemType: nextTask.itemType, priority: nextTask.priority,
                },
                navigateTo,
                showLevel: true,
                showPriority: true,
              }),
              h(TaskStartControl, { task: nextTask, onStarted: fetchRuns, label: "Start Working", runModes: true, navigateTo }),
              liveProgress && liveProgress.taskId === nextTask.id
                ? h("div", {
                    class: "hench-empty-live-progress",
                    role: liveProgress.status === "failed" ? "alert" : "status",
                  },
                    liveProgress.status === "failed"
                      ? h("div", null,
                          h("p", { class: "hench-empty-live-error" },
                            "Failed to start: ", liveProgress.error || "unknown error",
                          ),
                          // hench stopped the run because n-dx's config changed
                          // since the last run: offer the accept a refused start offers.
                          liveProgress.configChanged
                            ? h(ConfigChangedAccept, {
                                paths: liveProgress.configChanged.paths,
                                onAccepted: (accepted: string[]) => {
                                  setLiveProgress(null);
                                  setAcceptedConfig(acceptedNotice(accepted));
                                },
                              })
                            : null,
                          // …or at the sandbox gate: say where the switch is and offer it.
                          liveGate
                            ? h(SandboxGateOffer, {
                                gate: liveGate,
                                onTurnedOff: (written: { localFile: string; created: boolean }) => {
                                  setLiveProgress(null);
                                  setAcceptedConfig(sandboxOffNotice(written));
                                },
                              })
                            : null,
                        )
                      : h("p", { class: "hench-empty-hint" },
                          liveProgress.status === "starting" ? "Starting…" : "Running…",
                          liveProgress.lastOutput ? ` ${liveProgress.lastOutput}` : "",
                        ),
                  )
                : null,
              acceptedConfig ? h("p", { class: "hench-empty-hint", role: "status" }, acceptedConfig) : null,
            )
          : h("p", { class: "hench-empty-hint" },
              "Nothing pending. ",
              navigateTo
                ? h("button", {
                    class: "hench-empty-link-btn",
                    onClick: () => navigateTo("prd"),
                  }, "Add a task")
                : h("code", null, `${cliName} add`),
              " to get started.",
            ),
      ),
    );
  }

  // ── Detail view ──
  if (selectedRunId && !detailLoading && runDetail) {
    return h("div", { class: "hench-runs-container" },
      h(RunDetailView, { run: runDetail, onBack: handleBack, navigateTo }),
    );
  }

  if (selectedRunId && detailLoading) {
    return h("div", { class: "hench-runs-container" },
      h("div", { class: "loading" }, "Loading run detail..."),
    );
  }

  // ── List view ──
  return h("div", { class: "hench-runs-container" },
    // Visually-hidden ARIA live regions for run state transitions.
    // Polite: task start / completion (throttled). Assertive: failures.
    h("div", { class: "sr-only", "aria-live": "polite", "aria-atomic": "true" }, politeMsg),
    h("div", { class: "sr-only", "aria-live": "assertive", "aria-atomic": "true" }, assertiveMsg),
    h("div", { class: "hench-runs-header" },
      h(BrandedHeader, { product: "hench", title: "Hench", class: "branded-header-hench" }),
      h("div", { class: "hench-runs-title-row" },
        h("h2", null, "Execution History"),
        h("div", { class: "hench-runs-count" }, `${runs.length} run${runs.length === 1 ? "" : "s"}`),
      ),
    ),

    // Deep-link error banner
    deepLinkErrorBanner(deepLinkError, () => setDeepLinkError(null)),

    // Active tasks panel — shown at top when there are running tasks
    h(ActiveTasksPanel, { runs: activeRuns, navigateTo }),

    // Aggregate metrics
    h(RunMetrics, { runs }),

    // Filter bar
    h("div", { class: "hench-filter-bar" },
      (["all", "completed", "failed", "running"] as const).map((key) =>
        h("button", {
          key,
          class: `toggle-btn${statusFilter === key ? " active" : ""}`,
          onClick: () => setStatusFilter(key),
        },
          key === "all" ? "All" : key.charAt(0).toUpperCase() + key.slice(1),
          statusCounts[key] > 0
            ? h("span", { class: "hench-filter-count" }, ` (${statusCounts[key]})`)
            : null,
        ),
      ),
      // Vendor filter — only show when multiple vendors exist
      uniqueVendors.length > 1
        ? h("select", {
            class: "hench-filter-select",
            value: vendorFilter,
            onChange: (e: Event) => setVendorFilter((e.target as HTMLSelectElement).value),
            "aria-label": "Filter by vendor",
          },
            h("option", { value: "all" }, "All Vendors"),
            uniqueVendors.map((v) =>
              h("option", { key: v, value: v }, v),
            ),
          )
        : null,
      // Model filter — only show when multiple models exist
      uniqueModels.length > 1
        ? h("select", {
            class: "hench-filter-select",
            value: modelFilter,
            onChange: (e: Event) => setModelFilter((e.target as HTMLSelectElement).value),
            "aria-label": "Filter by model",
          },
            h("option", { value: "all" }, "All Models"),
            uniqueModels.map((m) =>
              h("option", { key: m, value: m }, m),
            ),
          )
        : null,
      // Worktree filter — only when runs came from more than one worktree
      multipleWorktrees
        ? h("select", {
            class: "hench-filter-select hench-filter-select-mono",
            value: worktreeFilter,
            onChange: (e: Event) => setWorktreeFilter((e.target as HTMLSelectElement).value),
            "aria-label": "Filter by worktree",
          },
            h("option", { value: "all" }, "All Worktrees"),
            worktreeOptions.map((wt) =>
              h("option", { key: wt.path, value: wt.path },
                wt.branch ? `${wt.name} (${wt.branch})` : wt.name,
              ),
            ),
          )
        : null,
    ),

    // Runs list
    h("div", { class: "hench-runs-list" },
      filteredRuns.map((run) => {
        const isHL = highlightedRunId === run.id;
        return h(RunCard, {
          key: run.id,
          run,
          isSelected: selectedRunId === run.id,
          isHighlighted: isHL,
          isNewestOfTask: newestIds.has(run.id),
          showWorktree: multipleWorktrees,
          onClick: () => handleSelectRun(run.id),
          navigateTo,
          cardRef: isHL ? deepLinkCardRef : undefined,
        });
      }),
      filteredRuns.length === 0
        ? h("div", { class: "hench-no-results" }, "No runs match the selected filter.")
        : null,
    ),
  );
}
