/**
 * The global monitor's views — Overview, All runs, Attention, Queue — drawn
 * from the model main sends. Read-only: a row opens its run in the project's
 * dashboard, where every execution control lives; nothing here starts, stops,
 * retries or approves anything.
 */

import type { ShellApi, ShellState, WorkspaceSection } from "../shared/ipc.js";
import { WORKSPACE_SECTION_LABELS } from "../shared/ipc.js";
import {
  QUEUE_REASON_LABEL,
  RUN_CLASS_LABEL,
  START_SOURCE_LABEL,
  activeSummary,
  attentionRows,
  formatDuration,
  groupRows,
  reposFooter,
  type MonitorModel,
  type MonitorRepo,
  type MonitorRow,
  type MonitorRun,
} from "../shared/monitor-model.js";
import { el } from "./dom.js";

function ago(iso: string | null, now: number): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? `${formatDuration(now - t)} ago` : null;
}

function chip(text: string, tone?: string): HTMLSpanElement {
  const node = el("span", "chip", text);
  if (tone) node.dataset.tone = tone;
  return node;
}

function runDetail(run: MonitorRun, now: number): string[] {
  const parts: string[] = [];
  if (run.class === "failed") {
    const when = ago(run.finishedAt, now);
    if (when) parts.push(`ended ${when}`);
  } else {
    const when = ago(run.startedAt, now);
    if (when) parts.push(`started ${when}`);
    if (run.class === "no-heartbeat" && run.quietMs !== null) parts.push(`quiet ${formatDuration(run.quietMs)}`);
  }
  return parts;
}

function rowButton(title: string, where: string, chips: HTMLElement[], detail: string, open: () => void): HTMLLIElement {
  const item = el("li");
  const button = el("button", "monitor-row");
  button.type = "button";
  const head = el("span", "monitor-row-head");
  head.append(el("span", "monitor-row-title", title), ...chips);
  button.append(head, el("span", "monitor-row-meta", detail ? `${where} · ${detail}` : where));
  button.title = title;
  button.addEventListener("click", open);
  item.append(button);
  return item;
}

function renderRow(api: ShellApi, row: MonitorRow, now: number): HTMLLIElement {
  if (row.kind === "run") {
    const { run } = row;
    const label = run.class === "failed" && run.status !== "failed" ? `Failed (${run.status.replace(/_/g, " ")})` : RUN_CLASS_LABEL[run.class];
    const tone = run.class === "failed" ? "danger" : run.class === "no-heartbeat" ? "warning" : "ok";
    const chips = [chip(label, tone)];
    if (run.class !== "failed") chips.push(chip(START_SOURCE_LABEL[run.startedFrom]));
    return rowButton(run.title, `${run.repoName} · ${run.worktreeLabel}`, chips, runDetail(run, now).join(" · "), () =>
      api.send({ type: "open-run", projectId: run.projectId, worktreeKey: run.worktreeKey, taskId: run.taskId, runId: run.runId }),
    );
  }
  const { entry } = row;
  const open = () => api.send({ type: "open-run", projectId: entry.projectId, worktreeKey: entry.worktreeKey, taskId: entry.taskId, runId: null });
  if (row.kind === "queued") {
    const detail = `waiting ${formatDuration(row.entry.waitMs)} · ${QUEUE_REASON_LABEL[row.entry.reason]}`;
    return rowButton(entry.title, `${entry.repoName} · ${entry.worktreeLabel}`, [chip(`Queued #${row.entry.position}`)], detail, open);
  }
  const when = ago(row.entry.droppedAt, now);
  return rowButton(entry.title, `${entry.repoName} · ${entry.worktreeLabel}`, [chip("Dropped", "danger")], `${when ? `${when}: ` : ""}${row.entry.error}`, open);
}

function rowList(api: ShellApi, rows: MonitorRow[], empty: string, now: number): HTMLElement {
  if (rows.length === 0) return el("p", "monitor-empty", empty);
  const list = el("ul", "monitor-rows");
  list.append(...rows.map((row) => renderRow(api, row, now)));
  return list;
}

function header(title: string, subtitle: string, extra?: HTMLElement): HTMLElement {
  const head = el("header", "monitor-header");
  const words = el("div");
  words.append(el("h1", undefined, title), el("p", "monitor-subtitle", subtitle));
  head.append(words);
  if (extra) head.append(extra);
  return head;
}

function tile(label: string, value: string, tone?: string): HTMLElement {
  const node = el("div", "monitor-tile");
  if (tone) node.dataset.tone = tone;
  node.append(el("span", "monitor-tile-value", value), el("span", "monitor-tile-label", label));
  return node;
}

function slotsText(model: MonitorModel): string {
  const slots = model.hub.slots;
  return slots ? `${slots.inUse} / ${slots.max}` : "—";
}

function machineStrip(model: MonitorModel): HTMLElement {
  const strip = el("div", "monitor-strip");
  strip.append(
    tile("Dashboard slots in use", slotsText(model)),
    tile("Terminal runs", String(model.counts.terminalRuns)),
    tile("Queued", String(model.counts.queued)),
    tile("Admission", model.hub.memoryPaused ? "Paused: low memory" : model.hub.queueError ? "Unknown" : "Open", model.hub.memoryPaused ? "warning" : undefined),
  );
  return strip;
}

function repoCard(api: ShellApi, repo: MonitorRepo): HTMLElement {
  const card = el("button", "monitor-card");
  card.type = "button";
  const head = el("span", "monitor-card-head");
  const dot = el("span", "status-dot");
  dot.dataset.status = repo.status === "online" ? "reachable" : repo.status;
  head.append(dot, el("span", "monitor-card-title", repo.name));
  card.append(head);
  if (repo.status === "online") {
    const where = [repo.branch, `${repo.worktrees} ${repo.worktrees === 1 ? "worktree" : "worktrees"}`].filter(Boolean).join(" · ");
    card.append(el("span", "monitor-card-meta", where));
    card.append(el("span", "monitor-card-meta", `${repo.running} running · ${repo.attention} need attention · ${repo.queued} queued`));
  } else {
    card.append(el("span", "monitor-card-meta", repo.status === "starting" ? "Starting" : `Unavailable — ${repo.error ?? "no answer"}`));
  }
  card.addEventListener("click", () => api.send({ type: "select-repo", projectId: repo.id }));
  return card;
}

function footer(model: MonitorModel): HTMLElement {
  return el("footer", "monitor-footer", reposFooter(model));
}

function groupingToggle(api: ShellApi, state: ShellState): HTMLElement {
  const box = el("div", "segmented");
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", "Group runs");
  for (const [grouping, label] of [["status", "By status"], ["repo", "By repo"]] as const) {
    const button = el("button", "segmented-option", label);
    button.type = "button";
    button.setAttribute("aria-pressed", String(state.grouping === grouping));
    button.addEventListener("click", () => api.send({ type: "set-grouping", grouping }));
    box.append(button);
  }
  return box;
}

function overview(api: ShellApi, model: MonitorModel): HTMLElement[] {
  const cards = el("div", "monitor-cards");
  cards.append(...model.repos.map((repo) => repoCard(api, repo)));
  return [
    header("Overview", activeSummary(model)),
    machineStrip(model),
    model.repos.length ? cards : el("p", "monitor-empty", "No repositories registered."),
    footer(model),
  ];
}

function allRuns(api: ShellApi, state: ShellState, now: number): HTMLElement[] {
  const model = state.monitor;
  const groups = groupRows(model, state.grouping).map((group) => {
    const section = el("section", "monitor-group");
    const heading = el("h2", "monitor-group-title", group.title);
    heading.append(el("span", "monitor-count", String(group.rows.length)));
    section.append(heading);
    if (group.note) section.append(el("p", "monitor-group-note", group.note));
    section.append(rowList(api, group.rows, "Nothing here.", now));
    return section;
  });
  return [header("All runs", activeSummary(model), groupingToggle(api, state)), ...groups, footer(model)];
}

function attention(api: ShellApi, model: MonitorModel, now: number): HTMLElement[] {
  const { failed, noHeartbeat } = model.counts;
  const parts = [`${failed} failed`, `${noHeartbeat} with no heartbeat`, `${model.dropped.length} dropped from the queue`];
  return [
    header("Attention", `${parts.join(" · ")} · failures from the last hour`),
    rowList(api, attentionRows(model), "Nothing needs attention.", now),
    footer(model),
  ];
}

function queue(api: ShellApi, model: MonitorModel, now: number): HTMLElement[] {
  const subtitle = model.hub.queueError
    ? model.hub.queueError
    : `${model.counts.queued} waiting · ${slotsText(model)} dashboard slots in use · ${model.counts.terminalRuns} terminal runs (not counted against slots)`;
  const rows = model.queued.map((entry) => ({ kind: "queued" as const, entry }));
  return [header("Queue", subtitle), rowList(api, rows, "No queued runs.", now), footer(model)];
}

/** The section's content. */
export function renderMonitor(api: ShellApi, state: ShellState, section: WorkspaceSection): HTMLElement {
  const root = el("div", "monitor");
  const model = state.monitor;
  if (!model.loaded) {
    root.append(header(WORKSPACE_SECTION_LABELS[section], "Reading every repository…"));
    return root;
  }
  const now = Date.now();
  switch (section) {
    case "overview":
      root.append(...overview(api, model));
      break;
    case "all-runs":
      root.append(...allRuns(api, state, now));
      break;
    case "attention":
      root.append(...attention(api, model, now));
      break;
    case "queue":
      root.append(...queue(api, model, now));
      break;
  }
  return root;
}

/** The sidebar count beside a Workspace entry, or null for none. */
export function sectionCount(model: MonitorModel, section: WorkspaceSection): { value: number; tone?: string } | null {
  if (!model.loaded) return null;
  switch (section) {
    case "all-runs":
      return { value: model.counts.active };
    case "attention":
      return model.counts.attention > 0 ? { value: model.counts.attention, tone: "danger" } : { value: 0 };
    case "queue":
      return { value: model.counts.queued };
    default:
      return null;
  }
}
