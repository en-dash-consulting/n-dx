/**
 * The shell renderer: title strip, sidebar, and whatever the main area shows
 * when the dashboard view is hidden (connect screen, the global monitor).
 *
 * Sandboxed with no Node and no network (CSP `connect-src 'none'`); it knows
 * only the state main sends and talks back through `window.ndxDesktop`. All
 * text goes in through `textContent` — repository names, branches and task
 * titles come from the hub and are never parsed as markup.
 */

import { SIDEBAR_WIDTH, TITLE_STRIP_HEIGHT } from "../shared/layout.js";
import { WORKSPACE_SECTIONS, WORKSPACE_SECTION_LABELS, type ShellApi, type ShellState } from "../shared/ipc.js";
import type { SetupAction } from "../shared/setup-model.js";
import type { SidebarRepo } from "../shared/sidebar-model.js";
import { el, icon } from "./dom.js";
import { renderMonitor, sectionCount } from "./monitor-view.js";

declare global {
  interface Window {
    ndxDesktop: ShellApi;
  }
}

const api = window.ndxDesktop;

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`shell markup is missing #${id}`);
  return node as T;
}

const toggleButton = byId<HTMLButtonElement>("toggle-sidebar");
const backButton = byId<HTMLButtonElement>("back");
const forwardButton = byId<HTMLButtonElement>("forward");
const stripTitle = byId("strip-title");
const workspaceList = byId<HTMLUListElement>("workspace-list");
const repoList = byId<HTMLUListElement>("repo-list");
const sidebarFooter = byId("sidebar-footer");
const main = byId("main");

/**
 * Each monitor view's scroll position (All runs per grouping), kept while the
 * dashboard is shown so Back lands where the operator left, and across the
 * re-render every poll causes.
 */
const scrollByView = new Map<string, number>();
let shownView: string | null = null;
main.addEventListener("scroll", () => {
  if (shownView) scrollByView.set(shownView, main.scrollTop);
});

document.documentElement.style.setProperty("--strip-h", `${TITLE_STRIP_HEIGHT}px`);
document.documentElement.style.setProperty("--sidebar-w", `${SIDEBAR_WIDTH}px`);

toggleButton.append(icon(["M2.5 3.5h11v9h-11z", "M6 3.5v9"]));
backButton.append(icon(["M10 3.5 5.5 8l4.5 4.5"]));
forwardButton.append(icon(["M6 3.5 10.5 8 6 12.5"]));

toggleButton.addEventListener("click", () => api.send({ type: "toggle-sidebar" }));
backButton.addEventListener("click", () => api.send({ type: "back" }));
forwardButton.addEventListener("click", () => api.send({ type: "forward" }));

function sidebarButton(label: string, current: boolean, onClick: () => void): HTMLButtonElement {
  const button = el("button", "sidebar-item");
  button.type = "button";
  if (current) button.setAttribute("aria-current", "true");
  button.append(el("span", "sidebar-item-label", label));
  button.addEventListener("click", onClick);
  return button;
}

function renderWorkspace(state: ShellState): void {
  workspaceList.replaceChildren(
    ...WORKSPACE_SECTIONS.map((section) => {
      const current = state.view.kind === "section" && state.view.section === section;
      const item = el("li");
      const button = sidebarButton(WORKSPACE_SECTION_LABELS[section], current, () => api.send({ type: "select-section", section }));
      const count = state.connection.kind === "connected" ? sectionCount(state.monitor, section) : null;
      if (count) {
        const badge = el("span", "sidebar-count", String(count.value));
        if (count.tone) badge.dataset.tone = count.tone;
        button.append(badge);
      }
      item.append(button);
      return item;
    }),
  );
}

function renderFooter(state: ShellState): void {
  const { connection, monitor } = state;
  const lines: string[] = [];
  let warning: HTMLElement | null = null;
  if (connection.kind === "connected") {
    lines.push(`Hub on port ${connection.port}`);
    if (connection.warning) {
      warning = el("p", "sidebar-warning", connection.warning);
      warning.setAttribute("role", "status");
    }
    if (monitor.loaded) {
      const slots = monitor.hub.slots;
      lines.push(slots ? `${slots.inUse} / ${slots.max} dashboard slots` : "Dashboard slots unknown");
      const n = monitor.counts.terminalRuns;
      lines.push(`${n} terminal ${n === 1 ? "run" : "runs"}`);
    }
  } else {
    lines.push(connection.kind === "disconnected" ? "Hub not connected" : "Connecting to the hub…");
  }
  sidebarFooter.replaceChildren(...(state.update ? [updateCard(state.update)] : []), ...(warning ? [warning] : []), ...lines.map((line) => el("p", undefined, line)));
}

/** An app update in progress: what it waits for, with Update now and Not now. */
function updateCard(update: NonNullable<ShellState["update"]>): HTMLElement {
  const card = el("div", "update-card");
  card.setAttribute("role", "status");
  card.append(el("p", undefined, update.text));
  const actions: HTMLButtonElement[] = [];
  const action = (label: string, type: "update-now" | "update-later", primary: boolean) => {
    const button = el("button", "button", label);
    button.type = "button";
    if (primary) button.dataset.primary = "";
    button.addEventListener("click", () => api.send({ type }));
    actions.push(button);
  };
  if (update.canUpdateNow) action("Update now", "update-now", true);
  if (update.canPutOff) action("Not now", "update-later", false);
  if (actions.length > 0) {
    const row = el("div", "update-card-actions");
    row.append(...actions);
    card.append(row);
  }
  return card;
}

function renderRepo(repo: SidebarRepo, dashboardShown: boolean): HTMLLIElement {
  const item = el("li");
  const button = sidebarButton(repo.name, repo.selected && dashboardShown, () => api.send({ type: "select-repo", projectId: repo.id }));
  const dot = el("span", "status-dot");
  dot.dataset.status = repo.status;
  dot.title = repo.statusLabel;
  button.prepend(dot);
  if (repo.status !== "reachable") button.append(el("span", "sidebar-item-note", repo.statusLabel));
  button.title = `${repo.name} — ${repo.statusLabel}`;
  item.append(button);

  if (repo.worktrees.length > 1) {
    const list = el("ul", "worktree-list");
    for (const worktree of repo.worktrees) {
      const row = el("li");
      const label = worktree.isAnchor ? `${worktree.label} (main checkout)` : worktree.label;
      row.append(
        sidebarButton(label, worktree.selected && dashboardShown, () =>
          api.send({ type: "select-worktree", projectId: repo.id, worktreeKey: worktree.isAnchor ? null : worktree.key }),
        ),
      );
      list.append(row);
    }
    item.append(list);
  }
  return item;
}

function renderRepos(state: ShellState): void {
  if (state.repositories.length === 0) {
    const empty = el("li");
    empty.append(el("p", "sidebar-empty", state.connection.kind === "connected" ? "No repositories registered." : "Not connected."));
    repoList.replaceChildren(empty);
    return;
  }
  const dashboardShown = state.view.kind === "dashboard";
  repoList.replaceChildren(...state.repositories.map((repo) => renderRepo(repo, dashboardShown)));
}

const ACTION_LABELS: Record<SetupAction, string> = {
  "start-hub": "Start Hub…",
  "choose-ndx": "Choose ndx…",
  retry: "Retry",
};

/** The first action is the next step and is marked primary. */
function notice(title: string, lines: string[], command?: string | null, actions: readonly SetupAction[] = []): HTMLElement {
  const box = el("div", "notice");
  box.append(el("h1", undefined, title));
  for (const line of lines) box.append(el("p", undefined, line));
  if (command) box.append(el("code", undefined, command));
  if (actions.length > 0) {
    const row = el("div", "notice-actions");
    actions.forEach((type, index) => {
      const button = el("button", "button", ACTION_LABELS[type]);
      button.type = "button";
      if (index === 0) button.dataset.primary = "";
      button.addEventListener("click", () => api.send({ type }));
      row.append(button);
    });
    box.append(row);
  }
  return box;
}

function renderMain(state: ShellState): void {
  const { connection } = state;
  const monitorView =
    connection.kind === "connected" && state.view.kind === "section"
      ? state.view.section === "all-runs"
        ? `all-runs:${state.grouping}`
        : state.view.section
      : null;
  main.classList.toggle("main-monitor", monitorView !== null);
  // Not recorded while the content is swapped; set again once restored.
  shownView = null;
  if (connection.kind === "connecting") {
    main.replaceChildren(notice("Connecting to n-dx…", ["Looking for the n-dx hub."]));
  } else if (connection.kind === "starting") {
    main.replaceChildren(
      notice("Starting n-dx…", [connection.projectDir === null ? "Starting the n-dx hub again after the update; its queue comes back with it." : `Running ndx start for ${connection.projectDir}.`]),
    );
  } else if (connection.kind === "disconnected") {
    const { title, lines, command, actions } = connection.notice;
    main.replaceChildren(notice(title, lines, command, actions));
  } else if (state.view.kind === "section") {
    main.replaceChildren(renderMonitor(api, state, state.view.section));
    if (monitorView) {
      main.scrollTop = scrollByView.get(monitorView) ?? 0;
      shownView = monitorView;
    }
  } else if (state.repositories.length === 0) {
    main.replaceChildren(
      notice("No repositories", ["The hub has no repositories registered. Register one from its directory:"], "ndx start .", ["retry"]),
    );
  } else {
    const selected = state.repositories.find((r) => r.selected);
    if (!state.dashboardVisible && selected && selected.status !== "reachable") {
      const lines =
        selected.status === "starting"
          ? ["Its server is starting; the dashboard opens when it answers."]
          : ["The hub cannot reach this repository's server right now. It retries on its own; other repositories are unaffected."];
      main.replaceChildren(notice(`${selected.name} — ${selected.statusLabel}`, lines));
    } else {
      // The dashboard view sits over this area; this shows only while it loads.
      main.replaceChildren();
    }
  }
}

/** `mac`, `windows` or `system`: which frame controls the strip leaves room for (set by the main process). */
document.documentElement.dataset.chrome = new URLSearchParams(location.search).get("chrome") ?? "system";

function render(state: ShellState): void {
  document.documentElement.setAttribute("data-theme", state.theme);
  document.body.classList.toggle("sidebar-closed", !state.sidebarOpen);
  // Under the new pages: nothing here can be reached, and the strip may not drag what lies over it.
  document.body.classList.toggle("page-fills", state.pageFills);
  document.body.inert = state.pageFills;
  toggleButton.setAttribute("aria-pressed", String(state.sidebarOpen));
  backButton.disabled = !state.canGoBack;
  forwardButton.disabled = !state.canGoForward;

  const selected = state.repositories.find((r) => r.selected);
  const worktree = selected?.worktrees.find((w) => w.selected && !w.isAnchor);
  stripTitle.textContent =
    state.view.kind === "section"
      ? WORKSPACE_SECTION_LABELS[state.view.section]
      : selected
        ? worktree
          ? `${selected.name} · ${worktree.label}`
          : selected.name
        : "n-dx";

  renderWorkspace(state);
  renderRepos(state);
  renderFooter(state);
  renderMain(state);
}

api.onState(render);
void api.getState().then(render);
