/**
 * The Live page's worktree list: every worktree of the repository, full
 * width, each with when work last happened in it and what is live there now,
 * and a Delete per row plus a multi-select bulk Delete.
 *
 * Both deletes ask the same single confirmation (`deletePrompt`), then post
 * the paths to `POST /api/worktrees/remove`, which answers per worktree; a
 * row that was not deleted keeps its reason beside it. The rules are
 * `live-worktrees-model.ts`; the server re-checks every refusal.
 *
 * @module web/viewer/views/live-worktrees
 */

import { h } from "preact";
import { useCallback, useState } from "preact/hooks";
import { useWorktrees, type LiveSnapshot, type WorktreeEntry } from "../hooks/index.js";
import { errorOf } from "../utils/response-error.js";
import { worktreeRows } from "./live-model.js";
import {
  deleteBlock,
  deletePrompt,
  lastActivityLabel,
  removalNotice,
  sortWorktrees,
  worktreeName,
  type WorktreeRemovalResult,
} from "./live-worktrees-model.js";

/** "2 runs · 1 stuck · 1 job" from the live snapshot, keyed by worktree path. */
function liveCounts(snapshot: LiveSnapshot | null): Map<string, string> {
  const out = new Map<string, string>();
  if (!snapshot) return out;
  for (const { worktree, runs, stuck, jobs } of worktreeRows(snapshot).rows) {
    out.set(worktree.path, [
      runs > 0 ? `${runs} run${runs === 1 ? "" : "s"}` : null,
      jobs > 0 ? `${jobs} job${jobs === 1 ? "" : "s"}` : null,
      stuck > 0 ? `${stuck} stuck` : null,
    ].filter(Boolean).join(" · "));
  }
  return out;
}

interface RowProps {
  entry: WorktreeEntry;
  live: string | undefined;
  selected: boolean;
  busy: boolean;
  error: string | undefined;
  onToggle: (path: string) => void;
  onDelete: (entries: WorktreeEntry[]) => void;
}

function WorktreeRow({ entry, live, selected, busy, error, onToggle, onDelete }: RowProps) {
  const block = deleteBlock(entry);
  const name = worktreeName(entry);
  return h("li", { class: `live-wt-row${selected ? " live-wt-row-selected" : ""}` },
    h("input", {
      type: "checkbox",
      class: "live-wt-check",
      checked: selected,
      disabled: block !== null || busy,
      title: block ?? undefined,
      "aria-label": `Select ${name}`,
      onChange: () => onToggle(entry.path),
    }),
    h("span", { class: "live-wt-name" },
      h("span", { class: "live-chip live-chip-branch", title: entry.path }, name),
      entry.isAnchor ? h("span", { class: "live-chip" }, "main checkout") : null,
      entry.isServed ? h("span", { class: "live-chip" }, "this dashboard") : null,
      entry.dirtyFiles ? h("span", { class: "live-chip live-chip-warn" }, `${entry.dirtyFiles} uncommitted`) : null,
      h("span", { class: "live-wt-path live-muted" }, entry.path),
    ),
    h("span", { class: "live-wt-activity", title: entry.lastActivity?.at },
      lastActivityLabel(entry),
      live ? h("span", { class: "live-muted" }, ` · ${live}`) : null,
    ),
    h("span", { class: "live-wt-actions" },
      h("button", {
        type: "button",
        class: "cmd-btn cmd-btn-secondary live-wt-delete",
        disabled: block !== null || busy,
        title: block ?? `Delete ${name}`,
        "aria-label": `Delete ${name}`,
        onClick: () => onDelete([entry]),
      }, "Delete"),
    ),
    error ? h("span", { class: "live-error live-wt-error", role: "alert" }, error) : null,
  );
}

export function WorktreeList({ snapshot }: { snapshot: LiveSnapshot | null }) {
  const { worktrees, refetch } = useWorktrees();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<Map<string, string>>(new Map());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const toggle = useCallback((path: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path); else next.add(path);
      return next;
    });
  }, []);

  const remove = useCallback(async (entries: WorktreeEntry[]) => {
    if (entries.length === 0) return;
    // The one confirmation, for one row or many.
    if (!window.confirm(deletePrompt(entries))) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/worktrees/remove", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paths: entries.map((e) => e.path) }),
      });
      if (!res.ok) {
        setNotice(await errorOf(res, "Could not delete"));
        return;
      }
      const { results } = await res.json() as { results: WorktreeRemovalResult[] };
      setErrors((prev) => {
        const next = new Map(prev);
        for (const r of results) {
          if (r.removed) next.delete(r.path);
          else next.set(r.path, r.error ?? "Not deleted");
        }
        return next;
      });
      setSelected((prev) => {
        const next = new Set(prev);
        for (const r of results) if (r.removed) next.delete(r.path);
        return next;
      });
      setNotice(removalNotice(results));
      await refetch();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Could not delete");
    } finally {
      setBusy(false);
    }
  }, [refetch]);

  if (worktrees === null || worktrees.length === 0) return null;
  const rows = sortWorktrees(worktrees);
  const live = liveCounts(snapshot);
  // A selection whose row became undeletable (a run started) is not sent.
  const chosen = rows.filter((e) => selected.has(e.path) && deleteBlock(e) === null);

  return h("section", { class: "live-worktree-list", "aria-labelledby": "live-wt-h" },
    h("div", { class: "live-title-row" },
      h("h3", { id: "live-wt-h", class: "live-section-title" }, `Worktrees (${rows.length})`),
      h("button", {
        type: "button",
        class: "cmd-btn cmd-btn-secondary live-wt-bulk",
        disabled: busy || chosen.length === 0,
        onClick: () => { void remove(chosen); },
      }, busy ? "Deleting…" : chosen.length > 0 ? `Delete selected (${chosen.length})` : "Delete selected"),
      notice ? h("span", { class: "live-notice", role: "status" }, notice) : null,
    ),
    h("ul", { class: "live-wt-list" }, rows.map((entry) => h(WorktreeRow, {
      key: entry.path,
      entry,
      live: live.get(entry.path),
      selected: selected.has(entry.path),
      busy,
      error: errors.get(entry.path),
      onToggle: toggle,
      onDelete: (entries) => { void remove(entries); },
    }))),
  );
}
