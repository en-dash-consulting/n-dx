/**
 * The shell renderer: title strip, sidebar, and whatever the main area shows
 * when the dashboard view is hidden (connect screen, Workspace placeholders).
 *
 * Sandboxed with no Node and no network (CSP `connect-src 'none'`); it knows
 * only the state main sends and talks back through `window.ndxDesktop`. All
 * text goes in through `textContent` — repository names and branches come from
 * the hub and are never parsed as markup.
 */

import { SIDEBAR_WIDTH, TITLE_STRIP_HEIGHT } from "../shared/layout.js";
import { WORKSPACE_SECTIONS, WORKSPACE_SECTION_LABELS, type ShellApi, type ShellState } from "../shared/ipc.js";
import type { SidebarRepo } from "../shared/sidebar-model.js";

declare global {
  interface Window {
    ndxDesktop: ShellApi;
  }
}

const api = window.ndxDesktop;
const SVG_NS = "http://www.w3.org/2000/svg";

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`shell markup is missing #${id}`);
  return el as T;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** A 16px stroke icon from path data, in the text colour. */
function icon(paths: string[]): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

const toggleButton = byId<HTMLButtonElement>("toggle-sidebar");
const backButton = byId<HTMLButtonElement>("back");
const forwardButton = byId<HTMLButtonElement>("forward");
const stripTitle = byId("strip-title");
const workspaceList = byId<HTMLUListElement>("workspace-list");
const repoList = byId<HTMLUListElement>("repo-list");
const main = byId("main");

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
      item.append(sidebarButton(WORKSPACE_SECTION_LABELS[section], current, () => api.send({ type: "select-section", section })));
      return item;
    }),
  );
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

function notice(title: string, lines: string[], command?: string, retry = false): HTMLElement {
  const box = el("div", "notice");
  box.append(el("h1", undefined, title));
  for (const line of lines) box.append(el("p", undefined, line));
  if (command) box.append(el("code", undefined, command));
  if (retry) {
    const button = el("button", "button", "Retry");
    button.type = "button";
    button.addEventListener("click", () => api.send({ type: "retry" }));
    box.append(button);
  }
  return box;
}

function renderMain(state: ShellState): void {
  const { connection } = state;
  if (connection.kind === "connecting") {
    main.replaceChildren(notice("Connecting to n-dx…", ["Looking for the n-dx hub."]));
  } else if (connection.kind === "starting") {
    main.replaceChildren(notice("Starting n-dx…", [`Running ndx start for ${connection.projectDir}.`]));
  } else if (connection.kind === "disconnected") {
    main.replaceChildren(
      notice("Not connected to n-dx", [connection.reason, "Start the hub from a repository, then retry:"], connection.command, true),
    );
  } else if (state.view.kind === "section") {
    const label = WORKSPACE_SECTION_LABELS[state.view.section];
    main.replaceChildren(notice(label, ["The machine-wide monitor is not in this build yet. Pick a repository to open its dashboard."]));
  } else if (state.repositories.length === 0) {
    main.replaceChildren(
      notice("No repositories", ["The hub has no repositories registered. Register one from its directory:"], "ndx start .", true),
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

function render(state: ShellState): void {
  document.documentElement.setAttribute("data-theme", state.theme);
  document.body.classList.toggle("sidebar-closed", !state.sidebarOpen);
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
  renderMain(state);
}

api.onState(render);
void api.getState().then(render);
