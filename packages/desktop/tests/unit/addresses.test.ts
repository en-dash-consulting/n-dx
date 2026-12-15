import { describe, expect, it } from "vitest";

import { dashboardPath, dashboardUrl, hubOrigin, runView, sameSelection, selectionFromUrl } from "../../src/shared/addresses.js";
import { dashboardBounds, SIDEBAR_WIDTH, TITLE_STRIP_HEIGHT } from "../../src/shared/layout.js";

const ORIGIN = hubOrigin(3117);

describe("dashboardPath", () => {
  it("lands the anchor on Work → Now", () => {
    expect(dashboardPath({ projectId: "app", worktreeKey: null })).toBe("/p/app/work");
  });

  it("addresses a worktree by its key in the /w/ slot", () => {
    expect(dashboardPath({ projectId: "app", worktreeKey: "feature-x" })).toBe("/p/app/w/feature-x/work");
  });

  it("encodes ids and keys so a slash or space cannot escape its segment", () => {
    expect(dashboardPath({ projectId: "a b", worktreeKey: "fix/login" })).toBe("/p/a%20b/w/fix%2Flogin/work");
  });

  it("takes another view without doubling the slash", () => {
    expect(dashboardPath({ projectId: "app", worktreeKey: null }, "/prd")).toBe("/p/app/prd");
  });
});

describe("dashboardUrl", () => {
  it("puts a fresh nonce in ndx_nonce, encoded", () => {
    expect(dashboardUrl(3117, { projectId: "app", worktreeKey: null }, "n+1/2")).toBe("http://127.0.0.1:3117/p/app/work?ndx_nonce=n%2B1%2F2");
  });

  it("omits the nonce when the hub runs without auth", () => {
    expect(dashboardUrl(4000, { projectId: "app", worktreeKey: "k" }, null)).toBe("http://127.0.0.1:4000/p/app/w/k/work");
  });

  it("appends the nonce to a view that carries a query", () => {
    expect(dashboardUrl(3117, { projectId: "app", worktreeKey: null }, "n", "live/task/t1?run=r1")).toBe(
      "http://127.0.0.1:3117/p/app/live/task/t1?run=r1&ndx_nonce=n",
    );
  });
});

describe("runView (monitor deep links)", () => {
  it("opens a task's run on the running-task page, selecting it with ?run=", () => {
    const target = { projectId: "app", worktreeKey: "feat-x", taskId: "t1", runId: "r1" };
    expect(dashboardPath(target, runView(target))).toBe("/p/app/w/feat-x/live/task/t1?run=r1");
    expect(dashboardPath({ ...target, worktreeKey: null }, runView(target))).toBe("/p/app/live/task/t1?run=r1");
  });

  it("falls back to the run's own page when the run has no task", () => {
    const target = { projectId: "app", worktreeKey: null, taskId: null, runId: "r1" };
    expect(dashboardPath(target, runView(target))).toBe("/p/app/hench-runs/r1");
  });

  it("opens a queued request's worktree on Work, where its queue strip is", () => {
    expect(runView({ projectId: "app", worktreeKey: "k", taskId: "t1", runId: null })).toBe("work");
  });

  it("encodes ids so an untrusted value cannot leave its segment or add a parameter", () => {
    expect(runView({ projectId: "app", worktreeKey: null, taskId: "a/b?c", runId: "r&x=1" })).toBe("live/task/a%2Fb%3Fc?run=r%26x%3D1");
  });
});

describe("selectionFromUrl", () => {
  it("reads the project and worktree a page shows", () => {
    expect(selectionFromUrl(`${ORIGIN}/p/app/w/feature-x/prd?x=1`, ORIGIN)).toEqual({ projectId: "app", worktreeKey: "feature-x" });
    expect(selectionFromUrl(`${ORIGIN}/p/app/live/task/t1?run=r`, ORIGIN)).toEqual({ projectId: "app", worktreeKey: null });
  });

  it("decodes what dashboardPath encoded", () => {
    const sel = { projectId: "a b", worktreeKey: "fix/login" };
    expect(selectionFromUrl(`${ORIGIN}${dashboardPath(sel)}`, ORIGIN)).toEqual(sel);
  });

  it("ignores the hub home, other origins and malformed input", () => {
    expect(selectionFromUrl(`${ORIGIN}/`, ORIGIN)).toBeNull();
    expect(selectionFromUrl("http://127.0.0.1:9999/p/app/", ORIGIN)).toBeNull();
    expect(selectionFromUrl(`${ORIGIN}/p/%E0%A4%A/`, ORIGIN)).toBeNull();
    expect(selectionFromUrl("not a url", ORIGIN)).toBeNull();
  });
});

describe("sameSelection", () => {
  it("compares project and worktree, and null only with null", () => {
    expect(sameSelection({ projectId: "a", worktreeKey: null }, { projectId: "a", worktreeKey: null })).toBe(true);
    expect(sameSelection({ projectId: "a", worktreeKey: null }, { projectId: "a", worktreeKey: "k" })).toBe(false);
    expect(sameSelection(null, null)).toBe(true);
    expect(sameSelection(null, { projectId: "a", worktreeKey: null })).toBe(false);
  });
});

describe("dashboardBounds", () => {
  it("sits right of the open sidebar and below the strip", () => {
    expect(dashboardBounds(1200, 800, true)).toEqual({ x: SIDEBAR_WIDTH, y: TITLE_STRIP_HEIGHT, width: 1200 - SIDEBAR_WIDTH, height: 800 - TITLE_STRIP_HEIGHT });
  });

  it("takes the full width with the sidebar collapsed", () => {
    expect(dashboardBounds(1200, 800, false)).toEqual({ x: 0, y: TITLE_STRIP_HEIGHT, width: 1200, height: 800 - TITLE_STRIP_HEIGHT });
  });

  it("never goes negative in a tiny window", () => {
    expect(dashboardBounds(100, 10, true)).toMatchObject({ width: 0, height: 0 });
  });
});
