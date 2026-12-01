// @vitest-environment jsdom
/**
 * The Live page's worktree list: every worktree, its last activity, and
 * single or bulk delete behind exactly one confirmation; the main checkout
 * and a worktree with a running task offer no delete, and the server's
 * per-worktree answer lands on the rows.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { WorktreeEntry } from "../../../src/viewer/hooks/use-worktrees.js";
import { WorktreeList } from "../../../src/viewer/views/live-worktrees.js";
import {
  deleteBlock,
  deletePrompt,
  lastActivityLabel,
  removalNotice,
  sortWorktrees,
} from "../../../src/viewer/views/live-worktrees-model.js";

const HOUR = 3_600_000;

function entry(over: Partial<WorktreeEntry> = {}): WorktreeEntry {
  return {
    path: "/repo/.claude/worktrees/feat",
    branch: "feat/x",
    head: "abc",
    isAnchor: false,
    isServed: false,
    detached: false,
    bare: false,
    dirty: false,
    dirtyFiles: 0,
    runs: { total: 0, running: 0, lastFinishedAt: null, lastActivityAt: null, latest: null },
    server: { pidFile: false, pid: null, port: null },
    lastActivity: { at: new Date(Date.now() - 3 * HOUR).toISOString(), source: "git" },
    ...over,
  };
}

const MAIN = entry({ path: "/repo", branch: "main", isAnchor: true, isServed: true, lastActivity: { at: new Date(Date.now() - HOUR).toISOString(), source: "run" } });
const FEAT = entry();
const OLD = entry({ path: "/repo/.claude/worktrees/old", branch: "old", dirtyFiles: 2, lastActivity: { at: new Date(Date.now() - 72 * HOUR).toISOString(), source: "git" } });
const BUSY = entry({
  path: "/repo/.claude/worktrees/busy", branch: "busy",
  runs: { total: 1, running: 1, lastFinishedAt: null, lastActivityAt: null, latest: null },
});
const NEVER = entry({ path: "/repo/.claude/worktrees/never", branch: null, detached: true, lastActivity: null });

describe("the worktree list model", () => {
  it("puts the main checkout first, then the most recently worked in, never-worked last", () => {
    expect(sortWorktrees([NEVER, OLD, FEAT, MAIN]).map((e) => e.path))
      .toEqual([MAIN.path, FEAT.path, OLD.path, NEVER.path]);
  });

  it("labels when work last happened, and which signal said so", () => {
    expect(lastActivityLabel(FEAT)).toBe("Last work 3h ago · git");
    expect(lastActivityLabel(MAIN)).toBe("Last work 1h ago · hench run");
    expect(lastActivityLabel(BUSY)).toBe("Working now");
    expect(lastActivityLabel(NEVER)).toBe("No recorded work");
  });

  it("refuses the main checkout, the served worktree and a running task, with a reason", () => {
    expect(deleteBlock(MAIN)).toBe("The main checkout cannot be deleted");
    expect(deleteBlock(entry({ isServed: true }))).toBe("This dashboard is serving this worktree");
    expect(deleteBlock(BUSY)).toBe("A task is running in this worktree");
    expect(deleteBlock(FEAT)).toBeNull();
  });

  it("asks one question that says the deletion is permanent, for one or many", () => {
    const one = deletePrompt([FEAT]);
    expect(one).toContain("Permanently delete the worktree feat/x?");
    expect(one).toContain("cannot be recovered");
    expect(one).toContain("Its branch and commits are kept.");
    const many = deletePrompt([FEAT, OLD]);
    expect(many).toContain("Permanently delete these 2 worktrees?");
    expect(many).toContain(OLD.path);
    expect(many).toContain("2 uncommitted changes are lost with them.");
  });

  it("summarises the per-worktree answer", () => {
    expect(removalNotice([{ path: "a", branch: null, removed: true, refused: false, error: null }])).toBe("Deleted 1 worktree");
    expect(removalNotice([
      { path: "a", branch: null, removed: true, refused: false, error: null },
      { path: "b", branch: null, removed: false, refused: true, error: "x" },
    ])).toBe("Deleted 1 worktree · 1 not deleted");
  });
});

describe("the rendered list", () => {
  let root: HTMLDivElement;
  let list: WorktreeEntry[];
  let removeAnswer: unknown;
  let removeBodies: Array<{ paths: string[] }>;
  let confirm: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    list = [MAIN, FEAT, OLD, BUSY, NEVER];
    removeBodies = [];
    removeAnswer = { results: [] };
    confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    vi.stubGlobal("WebSocket", class { onmessage = null; onopen = null; onclose = null; close() {} });
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("/api/worktrees/remove")) {
        removeBodies.push(JSON.parse(String(init?.body)));
        return { ok: true, status: 200, json: async () => removeAnswer };
      }
      if (String(url).includes("/api/worktrees")) return { ok: true, status: 200, json: async () => list };
      return { ok: true, status: 200, json: async () => ({}) };
    }));
  });

  afterEach(() => {
    render(null, root);
    root.remove();
    vi.unstubAllGlobals();
  });

  async function flush() {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  }

  async function mount() {
    act(() => { render(h(WorktreeList, { snapshot: null }), root); });
    await act(async () => { await flush(); });
  }

  function row(path: string): HTMLLIElement {
    const li = [...root.querySelectorAll<HTMLLIElement>(".live-wt-row")].find((el) => el.textContent?.includes(path));
    if (!li) throw new Error(`no row for ${path}`);
    return li;
  }

  async function click(el: Element) {
    await act(async () => { (el as HTMLElement).click(); await flush(); });
  }

  it("lists every worktree full width with its last activity", async () => {
    await mount();
    const section = root.querySelector(".live-worktree-list");
    expect(section?.querySelector("h3")?.textContent).toBe("Worktrees (5)");
    expect(root.querySelectorAll(".live-wt-row")).toHaveLength(5);
    expect(row(FEAT.path).textContent).toContain("Last work 3h ago");
    expect(row(BUSY.path).textContent).toContain("Working now");
    expect(row(MAIN.path).textContent).toContain("main checkout");
  });

  it("offers no delete for the main checkout or a worktree with a running task, and says why", async () => {
    await mount();
    for (const e of [MAIN, BUSY]) {
      const btn = row(e.path).querySelector<HTMLButtonElement>(".live-wt-delete")!;
      expect(btn.disabled).toBe(true);
      expect(row(e.path).querySelector<HTMLInputElement>(".live-wt-check")!.disabled).toBe(true);
    }
    expect(row(MAIN.path).querySelector(".live-wt-delete")!.getAttribute("title")).toBe("The main checkout cannot be deleted");
    expect(row(BUSY.path).querySelector(".live-wt-delete")!.getAttribute("title")).toBe("A task is running in this worktree");
  });

  it("deletes one worktree after exactly one confirmation", async () => {
    removeAnswer = { results: [{ path: FEAT.path, branch: "feat/x", removed: true, refused: false, error: null }] };
    await mount();
    await click(row(FEAT.path).querySelector(".live-wt-delete")!);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0]).toContain("Permanently delete the worktree feat/x?");
    expect(removeBodies).toEqual([{ paths: [FEAT.path] }]);
    expect(root.querySelector(".live-notice")?.textContent).toBe("Deleted 1 worktree");
  });

  it("sends nothing when the confirmation is declined", async () => {
    confirm.mockReturnValue(false);
    await mount();
    await click(row(FEAT.path).querySelector(".live-wt-delete")!);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(removeBodies).toEqual([]);
  });

  it("bulk-deletes the selected worktrees after exactly one confirmation, and shows each failure on its row", async () => {
    removeAnswer = {
      results: [
        { path: FEAT.path, branch: "feat/x", removed: true, refused: false, error: null },
        { path: OLD.path, branch: "old", removed: false, refused: false, error: "fatal: 'old' is locked" },
      ],
    };
    await mount();
    const bulk = root.querySelector<HTMLButtonElement>(".live-wt-bulk")!;
    expect(bulk.disabled).toBe(true);

    await click(row(FEAT.path).querySelector(".live-wt-check")!);
    await click(row(OLD.path).querySelector(".live-wt-check")!);
    expect(bulk.textContent).toBe("Delete selected (2)");

    await click(bulk);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0]).toContain("Permanently delete these 2 worktrees?");
    expect(removeBodies).toHaveLength(1);
    expect(removeBodies[0].paths.sort()).toEqual([FEAT.path, OLD.path].sort());
    expect(row(OLD.path).querySelector(".live-wt-error")?.textContent).toBe("fatal: 'old' is locked");
    expect(root.querySelector(".live-notice")?.textContent).toBe("Deleted 1 worktree · 1 not deleted");
  });
});
