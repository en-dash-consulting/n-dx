/**
 * Active Tasks Panel — shows currently executing tasks prominently at the
 * top of the Hench UI.
 *
 * Combines data from two sources:
 * 1. Hench runs with status "running" (from /api/hench/runs)
 * 2. Active task executions triggered via the dashboard (from /api/hench/execute/status)
 *
 * Updates in real-time via WebSocket ("hench:task-execution-progress" events)
 * and periodic polling as a fallback.
 *
 * Displays task title, start time, elapsed duration (live-ticking), health
 * status (stale detection) and the Live feed's liveness verdict. It has no
 * controls that end a run: Live is the one place that does, and each card
 * links there.
 */

import { appUrl, getWebSocketUrl, acceptsFrame } from "../base-path.js";
import { h } from "preact";
import { useState, useEffect, useCallback, useRef } from "preact/hooks";
import { RexTaskLink } from "./rex-task-link.js";
import { ElapsedTime } from "./elapsed-time.js";
import { PeekLink } from "./live-tab.js";
import { livenessBadge, useLive, type LiveRunSummary } from "../hooks/index.js";
import type { NavigateTo } from "../types.js";
import { openWebSocket } from "../session.js";
import { formatElapsedSince } from "../utils/format.js";

// ── Types ────────────────────────────────────────────────────────────

export interface ActiveRun {
  id: string;
  taskId: string;
  taskTitle: string;
  /** The task's short title; the row shows it in place of the title. */
  taskShortTitle?: string;
  taskStatus?: string;
  startedAt: string;
  lastActivityAt?: string;
  status: string;
  turns: number;
  model: string;
}

interface ExecutionState {
  taskId: string;
  taskTitle: string;
  runId: string;
  /** `held`: paused between tasks for an update. */
  status: "starting" | "running" | "completed" | "failed" | "held";
  startedAt: string;
  finishedAt?: string;
  lastOutput?: string;
  /** Live tokens/sec from the most recent LLM turn (API-mode vendors: local, google). */
  tokensPerSecond?: number;
  error?: string;
}

export interface ActiveTasksPanelProps {
  /** Running runs from the parent (from /api/hench/runs with status=running). */
  runs: ActiveRun[];
  navigateTo?: NavigateTo;
}

// ── Helpers ──────────────────────────────────────────────────────────

const STALE_THRESHOLD_MS = 5 * 60 * 1000;

function isStale(run: ActiveRun): boolean {
  if (!run.lastActivityAt) return true; // Legacy run
  return Date.now() - new Date(run.lastActivityAt).getTime() > STALE_THRESHOLD_MS;
}

function formatStartTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
}

// ── Active task card ─────────────────────────────────────────────────

function ActiveTaskCard({ run, navigateTo, verdict }: {
  run: ActiveRun;
  navigateTo?: NavigateTo;
  /** The Live feed's verdict for this run, absent until the feed answers. */
  verdict?: LiveRunSummary;
}) {
  const stale = isStale(run);
  const badge = livenessBadge(verdict?.liveness);

  return h("div", {
    class: `active-task-card${stale ? " active-task-card-stale" : ""}`,
  },
    // Pulsing status indicator
    h("div", { class: "active-task-pulse-wrapper", "aria-hidden": "true" },
      h("span", { class: `active-task-pulse${stale ? " active-task-pulse-stale" : ""}` }),
    ),

    // Main content
    h("div", { class: "active-task-content" },
      // Title row
      h("div", { class: "active-task-title-row" },
        navigateTo && run.taskId
          ? h(RexTaskLink, {
              task: {
                id: run.taskId,
                title: run.taskTitle,
                shortTitle: run.taskShortTitle,
                status: run.taskStatus ?? "in_progress",
              },
              navigateTo,
              compact: true,
              showStatus: false,
              class: "active-task-link",
            })
          : h("span", { class: "active-task-title", title: run.taskShortTitle ? run.taskTitle : undefined }, run.taskShortTitle ?? run.taskTitle),
        badge
          ? h("span", { class: `live-chip live-verdict live-verdict-${badge.mod}`, title: verdict?.livenessReason ?? undefined }, badge.label)
          : stale
            ? h("span", { class: "active-task-stale-badge" }, "Possibly stuck")
            : null,
        // Runs are ended in Live, so there is one place that does it.
        h(PeekLink, {
          target: run.taskId
            ? { view: "live-task", subId: run.taskId, worktree: null }
            : { view: "live", subId: null, worktree: null },
          navigateTo,
          class: "active-task-live-link",
        }, "Manage in Live"),
      ),

      // Metadata row — elapsed time is isolated in its own component to
      // prevent the entire card from re-rendering on every 1-second tick.
      h("div", { class: "active-task-meta" },
        h("span", { class: "active-task-elapsed", title: "Elapsed time" },
          h("span", { class: "active-task-meta-icon", "aria-hidden": "true" }, "⏱"),
          h(ElapsedTime, { startedAt: run.startedAt, formatter: formatElapsedSince }),
        ),
        h("span", { class: "active-task-started", title: `Started at ${formatStartTime(run.startedAt)}` },
          h("span", { class: "active-task-meta-icon", "aria-hidden": "true" }, "▶"),
          formatStartTime(run.startedAt),
        ),
        run.turns > 0
          ? h("span", { class: "active-task-turns", title: `${run.turns} turns completed` },
              h("span", { class: "active-task-meta-icon", "aria-hidden": "true" }, "↻"),
              `${run.turns} turns`,
            )
          : null,
        h("span", { class: `active-task-model active-task-model-${run.model}` }, run.model),
      ),
    ),
  );
}

// ── Execution state card (for dashboard-triggered executions) ────────

function ExecutionCard({ exec }: { exec: ExecutionState }) {
  const isStarting = exec.status === "starting";
  // Show last non-blank line from stdout as a live status hint
  const lastLine = exec.lastOutput
    ?.split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .at(-1);

  return h("div", {
    class: `active-task-card${isStarting ? " active-task-card-starting" : ""}`,
  },
    h("div", { class: "active-task-pulse-wrapper", "aria-hidden": "true" },
      h("span", { class: `active-task-pulse${isStarting ? " active-task-pulse-starting" : ""}` }),
    ),
    h("div", { class: "active-task-content" },
      h("div", { class: "active-task-title-row" },
        h("span", { class: "active-task-title" }, exec.taskTitle),
        isStarting
          ? h("span", { class: "active-task-starting-badge" }, "Starting…")
          : null,
      ),
      h("div", { class: "active-task-meta" },
        h("span", { class: "active-task-elapsed", title: "Elapsed time" },
          h("span", { class: "active-task-meta-icon", "aria-hidden": "true" }, "⏱"),
          h(ElapsedTime, { startedAt: exec.startedAt, formatter: formatElapsedSince }),
        ),
        h("span", { class: "active-task-started", title: `Started at ${formatStartTime(exec.startedAt)}` },
          h("span", { class: "active-task-meta-icon", "aria-hidden": "true" }, "▶"),
          formatStartTime(exec.startedAt),
        ),
        exec.tokensPerSecond !== undefined
          ? h("span", {
              class: "active-task-toks",
              title: "Tokens per second (most recent LLM turn)",
            },
              h("span", { class: "active-task-meta-icon", "aria-hidden": "true" }, "⚡"),
              `${exec.tokensPerSecond} tok/s`,
            )
          : null,
      ),
      // Live output hint — last line of stdout, updated via WebSocket
      lastLine
        ? h("div", { class: "active-task-last-output", title: "Last output from hench" },
            h("span", { class: "active-task-meta-icon", "aria-hidden": "true" }, "›"),
            h("span", { class: "active-task-last-output-text" }, lastLine),
          )
        : null,
    ),
  );
}

// ── Browser notification helper ───────────────────────────────────

function fireNotification(title: string, body: string) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  try {
    new Notification(title, { body, icon: appUrl("/n-dx.png"), silent: false });
  } catch {
    // Notifications blocked or unavailable in this context
  }
}

// ── Main panel ───────────────────────────────────────────────────────

export function ActiveTasksPanel({ runs, navigateTo }: ActiveTasksPanelProps) {
  const [executions, setExecutions] = useState<ExecutionState[]>([]);
  const verdicts = new Map((useLive()?.runs ?? []).map((r) => [r.runId, r]));
  const wsRef = useRef<WebSocket | null>(null);
  // Tracks task IDs that have ever been seen as active (running/starting), so that
  // a "completed" WS event can fire a notification even if it races ahead of the
  // initial fetchExecutions response.
  const knownActiveTaskIds = useRef<Set<string>>(new Set());

  // Track whether notification permission has been asked this session.
  // We do NOT call requestPermission() on mount — Chrome 80+ auto-denies without
  // a user gesture, which locks out notifications permanently for the session.
  const [notifState, setNotifState] = useState<"default" | "granted" | "denied">(() =>
    typeof Notification !== "undefined" ? Notification.permission : "denied",
  );

  const handleEnableNotifications = useCallback(() => {
    if (typeof Notification === "undefined") return;
    Notification.requestPermission().then((result) => {
      setNotifState(result);
    }).catch(() => {});
  }, []);

  // Fetch active dashboard-triggered executions
  const fetchExecutions = useCallback(async () => {
    try {
      const res = await fetch("/api/hench/execute/status");
      if (res.ok) {
        const data = await res.json();
        const active = (data.executions ?? []).filter(
          (e: ExecutionState) => e.status === "running" || e.status === "starting",
        );
        // Seed knownActiveTaskIds so WS "completed" events that race ahead of this
        // fetch can still fire a notification.
        for (const e of active) knownActiveTaskIds.current.add(e.taskId);
        setExecutions(active);
      }
    } catch {
      // Silently fail
    }
  }, []);

  // WebSocket + polling with exponential-backoff reconnect
  useEffect(() => {
    let mounted = true;
    fetchExecutions();

    const wsUrl = getWebSocketUrl();

    let reconnectDelay = 1000; // ms; doubles on each failure, capped at 30 s
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    function handleMessage(event: MessageEvent) {
      if (!mounted) return;
      try {
        const msg = JSON.parse(event.data as string);
        // Another worktree's frame on the shared socket — not ours to react to.
        if (!acceptsFrame(msg)) return;
        if (msg.type === "hench:task-execution-progress" && msg.state) {
          const state = msg.state as ExecutionState;
          // Track any active task so that fast-completing tasks are still
          // recognized even if the initial fetchExecutions hasn't resolved yet.
          if (state.status === "running" || state.status === "starting") {
            knownActiveTaskIds.current.add(state.taskId);
          }
          setExecutions((prev) => {
            // Paused for an update: no longer active, and neither done nor
            // failed — off the list, without a notification. The job tray
            // and Live show it paused.
            if (state.status === "held") {
              knownActiveTaskIds.current.delete(state.taskId);
              return prev.filter((e) => e.taskId !== state.taskId);
            }
            // If completed/failed, remove from the list and notify
            if (state.status === "completed" || state.status === "failed") {
              const wasActive =
                prev.some((e) => e.taskId === state.taskId) ||
                knownActiveTaskIds.current.has(state.taskId);
              if (wasActive) {
                knownActiveTaskIds.current.delete(state.taskId);
                if (state.status === "completed") {
                  fireNotification("Task complete", state.taskTitle);
                } else {
                  fireNotification("Task failed", `${state.taskTitle}${state.error ? ` — ${state.error}` : ""}`);
                }
              }
              return prev.filter((e) => e.taskId !== state.taskId);
            }
            // Update or add
            const idx = prev.findIndex((e) => e.taskId === state.taskId);
            if (idx >= 0) {
              const updated = [...prev];
              updated[idx] = state;
              return updated;
            }
            return [...prev, state];
          });
        }
      } catch {
        // Ignore malformed messages
      }
    }

    function connect() {
      if (!mounted) return;
      try {
        const ws = openWebSocket(wsUrl);
        wsRef.current = ws;

        ws.onmessage = handleMessage;

        ws.onopen = () => {
          reconnectDelay = 1000; // reset backoff on successful connect
        };

        ws.onclose = () => {
          wsRef.current = null;
          if (!mounted) return;
          // Schedule reconnect with exponential backoff (max 30 s)
          reconnectTimer = setTimeout(() => {
            reconnectDelay = Math.min(reconnectDelay * 2, 30_000);
            connect();
          }, reconnectDelay);
        };

        ws.onerror = () => {
          // onclose fires after onerror — reconnect is handled there
        };
      } catch {
        // WebSocket not supported; fall back to polling only
      }
    }

    connect();

    // Poll as fallback every 5 seconds (covers WS gaps during reconnect)
    const interval = setInterval(fetchExecutions, 5000);

    return () => {
      mounted = false;
      clearInterval(interval);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      const ws = wsRef.current;
      if (ws) {
        try { ws.close(); } catch { /* ignore */ }
      }
      wsRef.current = null;
    };
  }, [fetchExecutions]);

  // Merge: running hench runs + dashboard-triggered executions.
  // Deduplicate by taskId (hench runs take priority since they have more data).
  const runTaskIds = new Set(runs.map((r) => r.taskId));
  const uniqueExecutions = executions.filter((e) => !runTaskIds.has(e.taskId));

  const totalActive = runs.length + uniqueExecutions.length;

  // Nothing active → don't render
  if (totalActive === 0) return null;

  return h("div", {
    class: "active-tasks-panel",
    role: "region",
    "aria-label": `${totalActive} active task${totalActive === 1 ? "" : "s"}`,
  },
    h("div", { class: "active-tasks-header" },
      h("div", { class: "active-tasks-header-left" },
        h("span", { class: "active-tasks-icon", "aria-hidden": "true" }, "◐"),
        h("h3", { class: "active-tasks-title" },
          `Active Task${totalActive === 1 ? "" : "s"}`,
        ),
        h("span", { class: "active-tasks-count" }, String(totalActive)),
      ),
      notifState === "default"
        ? h("button", {
            class: "active-tasks-notif-btn",
            title: "Enable browser notifications for task completion",
            onClick: handleEnableNotifications,
          }, "🔔 Notify me")
        : null,
    ),

    h("div", { class: "active-tasks-list" },
      // Hench runs first
      ...runs.map((run) =>
        h(ActiveTaskCard, { key: run.id, run, navigateTo, verdict: verdicts.get(run.id) }),
      ),
      // Then dashboard-triggered executions that aren't already in runs
      ...uniqueExecutions.map((exec) =>
        h(ExecutionCard, { key: exec.runId, exec }),
      ),
    ),
  );
}
