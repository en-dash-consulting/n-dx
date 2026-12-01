/**
 * Work's Statistics carousel: burn-down style trend panels across the top of
 * the Statistics tile, one metric each, scrolled sideways.
 *
 * - Task completion — tasks completed per day, or per sprint (the sprint length
 *   Settings › Project › Dashboard holds), with the share of runs that
 *   completed their task.
 * - Run error rate — of the runs that finished each day, the share that failed.
 * - Throughput — runs finished per day.
 * - Tokens per completed task — the day's run tokens over its completed tasks.
 *
 * Data: `GET /api/hench/trends` (`server/routes-work-trends.ts`), one row per
 * UTC day plus the sprint length in force; this module folds days into sprints.
 * Read through a plain fetch on mount and after each run start or end, as the
 * other Work panels read theirs, so a shared statistics cache can replace the
 * read without touching the panels.
 *
 * Charts are hand-drawn SVG in theme tokens, so they follow light and dark.
 * One series per chart: the panel title names it, each mark carries its value
 * as a tooltip, and a table holds the same numbers for screen readers.
 *
 * @module viewer/views/work-trends
 */

import { h, Fragment } from "preact";
import type { ComponentChild } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { useHenchRunsLiveRefresh } from "../hooks/index.js";

// ── Model ─────────────────────────────────────────────────────────────

/** One day, as `GET /api/hench/trends` answers it. */
export interface TrendDay {
  date: string;
  tasksCompleted: number;
  runsFinished: number;
  runsFailed: number;
  runsCompleted: number;
  tokens: number;
}

export interface TrendsResponse {
  generatedAt: string;
  sprintDays: number;
  days: TrendDay[];
}

/** One point of a chart; null value is a gap (nothing to divide by). */
export interface TrendPoint {
  label: string;
  /** Longer name for the tooltip and the table ("2026-11-30", "Nov 17 – Nov 30"). */
  title: string;
  value: number | null;
}

/** Days a per-day panel shows. */
export const TREND_WINDOW_DAYS = 14;
/** Sprints the per-sprint view shows. */
export const TREND_SPRINTS = 6;
/** Days read: enough for six sprints of the longest sprint Settings allows (90). */
export const TREND_READ_DAYS = 365;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Nov 30" for "2026-11-30". */
export function shortDate(date: string): string {
  const [, m, d] = date.split("-");
  return `${MONTHS[Number(m) - 1] ?? m} ${Number(d)}`;
}

/** The last `n` days, oldest first. */
export function lastDays(days: readonly TrendDay[], n: number): TrendDay[] {
  return days.slice(Math.max(0, days.length - n));
}

/** Sum of rows: one row standing for a span of days. */
function sumDays(rows: readonly TrendDay[]): TrendDay {
  const out: TrendDay = { date: rows[0]?.date ?? "", tasksCompleted: 0, runsFinished: 0, runsFailed: 0, runsCompleted: 0, tokens: 0 };
  for (const r of rows) {
    out.tasksCompleted += r.tasksCompleted;
    out.runsFinished += r.runsFinished;
    out.runsFailed += r.runsFailed;
    out.runsCompleted += r.runsCompleted;
    out.tokens += r.tokens;
  }
  return out;
}

/** A sprint: its summed figures and the days it spans. */
export interface SprintBucket extends TrendDay {
  start: string;
  end: string;
}

/**
 * The last `count` sprints of `sprintDays` days, oldest first. The current
 * sprint ends today (the last day given) and the rest count back from it, so a
 * sprint boundary is the same for every reader without a configured start
 * date. A sprint older than the days given is left out rather than shown short.
 */
export function foldSprints(days: readonly TrendDay[], sprintDays: number, count: number): SprintBucket[] {
  const len = Math.max(1, Math.floor(sprintDays));
  const out: SprintBucket[] = [];
  for (let i = 0; i < count; i++) {
    const end = days.length - i * len;
    const start = end - len;
    if (start < 0) break;
    const span = days.slice(start, end);
    out.unshift({ ...sumDays(span), start: span[0]!.date, end: span[span.length - 1]!.date });
  }
  return out;
}

/** `part / whole` as a percentage, or null when there is no whole. */
export function percent(part: number, whole: number): number | null {
  return whole > 0 ? (part / whole) * 100 : null;
}

export type CompletionBucket = "day" | "sprint";

/** Tasks completed per day (last two weeks) or per sprint (last six). */
export function completionSeries(t: TrendsResponse, bucket: CompletionBucket): TrendPoint[] {
  if (bucket === "sprint") {
    return foldSprints(t.days, t.sprintDays, TREND_SPRINTS).map((s) => ({
      label: shortDate(s.end),
      title: s.start === s.end ? shortDate(s.end) : `${shortDate(s.start)} – ${shortDate(s.end)}`,
      value: s.tasksCompleted,
    }));
  }
  return lastDays(t.days, TREND_WINDOW_DAYS).map((d) => ({ label: shortDate(d.date), title: d.date, value: d.tasksCompleted }));
}

/** The share of finished runs that failed, per day. */
export function errorRateSeries(t: TrendsResponse): TrendPoint[] {
  return lastDays(t.days, TREND_WINDOW_DAYS).map((d) => ({ label: shortDate(d.date), title: d.date, value: percent(d.runsFailed, d.runsFinished) }));
}

/** Runs finished per day. */
export function throughputSeries(t: TrendsResponse): TrendPoint[] {
  return lastDays(t.days, TREND_WINDOW_DAYS).map((d) => ({ label: shortDate(d.date), title: d.date, value: d.runsFinished }));
}

/** Run tokens per completed task, per day; a day with no completed task is a gap. */
export function tokensPerTaskSeries(t: TrendsResponse): TrendPoint[] {
  return lastDays(t.days, TREND_WINDOW_DAYS).map((d) => ({
    label: shortDate(d.date), title: d.date, value: d.tasksCompleted > 0 ? d.tokens / d.tasksCompleted : null,
  }));
}

/** A span's figures over the per-day window: the headline numbers. */
export function windowTotals(t: TrendsResponse): TrendDay {
  return sumDays(lastDays(t.days, TREND_WINDOW_DAYS));
}

export function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}k`;
  return String(Math.round(n));
}

const formatPercent = (n: number) => `${Math.round(n)}%`;

// ── Data ──────────────────────────────────────────────────────────────

export type TrendsState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; data: TrendsResponse };

/** The trends, read on mount and again when a run starts or ends. */
export function useWorkTrends(): TrendsState {
  const [state, setState] = useState<TrendsState>({ kind: "loading" });
  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/hench/trends?days=${TREND_READ_DAYS}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json() as TrendsResponse;
      if (!Array.isArray(data.days)) throw new Error("no days in the answer");
      setState({ kind: "ready", data });
    } catch (err) {
      // A refresh that fails keeps the figures already shown.
      setState((prev) => prev.kind === "ready" ? prev : { kind: "error", message: err instanceof Error ? err.message : String(err) });
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useHenchRunsLiveRefresh(load);
  return state;
}

// ── Chart ─────────────────────────────────────────────────────────────

const W = 320;
const H = 120;
const PAD_TOP = 8;
const PAD_BOTTOM = 18;
const PAD_X = 4;

/**
 * One series over time: bars for counts, a line with its area for rates and
 * ratios (the burn-down look). Each mark carries a tooltip; null values are
 * gaps. Values are labelled for the last point only; the rest are hover.
 */
export function TrendChart({ points, kind, format, label }: {
  points: readonly TrendPoint[];
  kind: "bars" | "line";
  format: (n: number) => string;
  /** The chart's accessible name. */
  label: string;
}) {
  const max = Math.max(1, ...points.map((p) => p.value ?? 0));
  const plotH = H - PAD_TOP - PAD_BOTTOM;
  const step = (W - PAD_X * 2) / Math.max(1, points.length);
  const y = (v: number) => PAD_TOP + plotH * (1 - v / max);
  const cx = (i: number) => PAD_X + step * i + step / 2;
  const baseline = PAD_TOP + plotH;
  // Label every other tick when crowded.
  const every = points.length > 8 ? 2 : 1;

  let marks;
  if (kind === "bars") {
    const bw = Math.max(2, step - 2);
    marks = points.map((p, i) => {
      const v = p.value ?? 0;
      const top = y(v);
      return h("g", { key: p.title, class: "wt-mark" },
        // A hit target the whole column tall, bigger than the bar.
        h("rect", { x: PAD_X + step * i, y: PAD_TOP, width: step, height: plotH, class: "wt-hit" },
          h("title", null, `${p.title}: ${p.value === null ? "no data" : format(p.value)}`)),
        v > 0 ? h("rect", { x: cx(i) - bw / 2, y: top, width: bw, height: baseline - top, rx: 2, class: "wt-bar" }) : null,
      );
    });
  } else {
    // Runs of consecutive values; a null breaks the line.
    const runs: Array<Array<[number, number]>> = [];
    let current: Array<[number, number]> = [];
    points.forEach((p, i) => {
      if (p.value === null) { if (current.length) runs.push(current); current = []; return; }
      current.push([cx(i), y(p.value)]);
    });
    if (current.length) runs.push(current);
    marks = h(Fragment, null,
      runs.map((run, r) => h(Fragment, { key: `run-${r}` },
        run.length > 1
          ? h("path", { class: "wt-area", d: `M${run[0]![0]},${baseline} ${run.map(([px, py]) => `L${px},${py}`).join(" ")} L${run[run.length - 1]![0]},${baseline} Z` })
          : null,
        run.length > 1 ? h("polyline", { class: "wt-line", points: run.map(([px, py]) => `${px},${py}`).join(" ") }) : null,
      )),
      points.map((p, i) => h("g", { key: p.title, class: "wt-mark" },
        h("rect", { x: PAD_X + step * i, y: PAD_TOP, width: step, height: plotH, class: "wt-hit" },
          h("title", null, `${p.title}: ${p.value === null ? "no runs" : format(p.value)}`)),
        p.value === null ? null : h("circle", { cx: cx(i), cy: y(p.value), r: 3, class: "wt-dot" }),
      )),
    );
  }

  const last = [...points].reverse().find((p) => p.value !== null);
  const lastIndex = last ? points.lastIndexOf(last) : -1;
  return h("svg", { class: "wt-chart", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": label },
    h("line", { x1: PAD_X, x2: W - PAD_X, y1: baseline, y2: baseline, class: "wt-axis" }),
    h("line", { x1: PAD_X, x2: W - PAD_X, y1: PAD_TOP, y2: PAD_TOP, class: "wt-grid" }),
    h("text", { x: W - PAD_X, y: PAD_TOP - 1, "text-anchor": "end", class: "wt-max" }, format(max)),
    marks,
    last && last.value !== null
      ? h("text", { x: Math.min(cx(lastIndex), W - PAD_X - 2), y: Math.max(PAD_TOP + 10, y(last.value) - 6), "text-anchor": "end", class: "wt-value" }, format(last.value))
      : null,
    points.map((p, i) => (i % every === (points.length - 1) % every
      ? h("text", { key: `x-${p.title}`, x: cx(i), y: H - 4, "text-anchor": "middle", class: "wt-tick" }, p.label)
      : null)),
  );
}

/** The same numbers as a table, for screen readers (the chart's table view). */
function TrendTable({ points, format, caption }: { points: readonly TrendPoint[]; format: (n: number) => string; caption: string }) {
  return h("table", { class: "sr-only" },
    h("caption", null, caption),
    h("tbody", null, points.map((p) => h("tr", { key: p.title },
      h("th", { scope: "row" }, p.title),
      h("td", null, p.value === null ? "no data" : format(p.value)),
    ))),
  );
}

// ── Panels ────────────────────────────────────────────────────────────

interface PanelSpec {
  id: string;
  title: string;
  headline: string;
  sub: string;
  points: TrendPoint[];
  kind: "bars" | "line";
  format: (n: number) => string;
  control?: ComponentChild;
}

function Panel({ spec, index, count }: { spec: PanelSpec; index: number; count: number }) {
  return h("section", {
    class: "wt-panel",
    "data-panel": spec.id,
    tabIndex: 0,
    role: "group",
    "aria-roledescription": "slide",
    "aria-label": `${index + 1} of ${count}: ${spec.title}`,
  },
    h("div", { class: "wt-panel-head" },
      h("h4", { class: "wt-title" }, spec.title),
      spec.control ?? null,
    ),
    h("p", { class: "wt-headline" }, spec.headline),
    h("p", { class: "wt-sub" }, spec.sub),
    h(TrendChart, { points: spec.points, kind: spec.kind, format: spec.format, label: `${spec.title}: ${spec.sub}` }),
    h(TrendTable, { points: spec.points, format: spec.format, caption: spec.title }),
  );
}

/** Day / Sprint for the completion panel: a two-button toggle. */
function BucketToggle({ value, onChange, sprintDays }: { value: CompletionBucket; onChange: (b: CompletionBucket) => void; sprintDays: number }) {
  return h("div", { class: "wt-toggle", role: "group", "aria-label": "Task completion per" },
    (["day", "sprint"] as const).map((b) => h("button", {
      key: b,
      type: "button",
      class: value === b ? "wt-toggle-btn wt-toggle-btn--on" : "wt-toggle-btn",
      "aria-pressed": value === b ? "true" : "false",
      "data-bucket": b,
      title: b === "sprint" ? `Sprints of ${sprintDays} days (Settings › Project › Sprint length)` : "Per day",
      onClick: () => onChange(b),
    }, b === "day" ? "Day" : "Sprint")),
  );
}

/** The panels, in carousel order, for one read of the trends. */
export function trendPanels(t: TrendsResponse, bucket: CompletionBucket, setBucket: (b: CompletionBucket) => void): PanelSpec[] {
  const totals = windowTotals(t);
  const completion = completionSeries(t, bucket);
  const current = completion[completion.length - 1]?.value ?? 0;
  const success = percent(totals.runsCompleted, totals.runsFinished);
  const errorRate = percent(totals.runsFailed, totals.runsFinished);
  const perTask = totals.tasksCompleted > 0 ? totals.tokens / totals.tasksCompleted : null;
  return [
    {
      id: "completion",
      title: "Task completion",
      headline: bucket === "sprint" ? `${current} this sprint` : `${current} today`,
      sub: success === null
        ? `Tasks completed per ${bucket === "sprint" ? `${t.sprintDays}-day sprint` : "day"}; no runs finished in two weeks.`
        : `Tasks completed per ${bucket === "sprint" ? `${t.sprintDays}-day sprint` : "day"}; ${formatPercent(success)} of runs in two weeks completed their task.`,
      points: completion,
      kind: "bars",
      format: formatCount,
      control: h(BucketToggle, { value: bucket, onChange: setBucket, sprintDays: t.sprintDays }),
    },
    {
      id: "error-rate",
      title: "Run error rate",
      headline: errorRate === null ? "No runs" : formatPercent(errorRate),
      sub: `Of ${totals.runsFinished} runs finished in two weeks, the share that failed, per day.`,
      points: errorRateSeries(t),
      kind: "line",
      format: formatPercent,
    },
    {
      id: "throughput",
      title: "Throughput",
      headline: `${totals.runsFinished} runs`,
      sub: "Runs finished per day over two weeks.",
      points: throughputSeries(t),
      kind: "bars",
      format: formatCount,
    },
    {
      id: "tokens-per-task",
      title: "Tokens per completed task",
      headline: perTask === null ? "No tasks completed" : formatCount(perTask),
      sub: "Run tokens over tasks completed, per day; a day with none completed is a gap.",
      points: tokensPerTaskSeries(t),
      kind: "line",
      format: formatCount,
    },
  ];
}

/**
 * The carousel: the panels side by side in a track that scrolls sideways.
 * Previous / Next buttons and the arrow keys (on a focused panel) move a panel
 * at a time; each panel is focusable.
 */
export function TrendCarousel() {
  const state = useWorkTrends();
  const [bucket, setBucket] = useState<CompletionBucket>("day");
  const track = useRef<HTMLDivElement>(null);

  const panelsEl = () => [...(track.current?.querySelectorAll<HTMLElement>(".wt-panel") ?? [])];
  const go = (by: -1 | 1, from?: HTMLElement) => {
    const panels = panelsEl();
    if (panels.length === 0) return;
    const scroller = track.current!;
    // From the focused panel, else from the first one in view.
    const at = from ? panels.indexOf(from)
      : Math.max(0, panels.findIndex((p) => p.offsetLeft + p.offsetWidth > scroller.scrollLeft + 1));
    const next = panels[Math.max(0, Math.min(panels.length - 1, at + by))]!;
    next.focus({ preventScroll: true });
    next.scrollIntoView?.({ behavior: "smooth", block: "nearest", inline: "start" });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const panel = (e.target as HTMLElement).closest?.(".wt-panel") as HTMLElement | null;
    if (!panel || (e.target as HTMLElement) !== panel) return;
    if (e.key === "ArrowRight") { e.preventDefault(); go(1, panel); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); go(-1, panel); }
  };

  if (state.kind === "loading") return h("p", { class: "work-stats-empty", role: "status" }, "Loading trends…");
  if (state.kind === "error") return h("p", { class: "work-stats-empty" }, `Could not read the trends: ${state.message}`);
  const panels = trendPanels(state.data, bucket, setBucket);
  return h("div", { class: "wt", role: "region", "aria-roledescription": "carousel", "aria-label": "Trends" },
    h("div", { class: "wt-nav" },
      h("button", { type: "button", class: "wt-nav-btn", "aria-label": "Previous trend", onClick: () => go(-1) }, "‹"),
      h("button", { type: "button", class: "wt-nav-btn", "aria-label": "Next trend", onClick: () => go(1) }, "›"),
    ),
    h("div", { class: "wt-track", ref: track, onKeyDown },
      panels.map((spec, i) => h(Panel, { key: spec.id, spec, index: i, count: panels.length })),
    ),
  );
}
