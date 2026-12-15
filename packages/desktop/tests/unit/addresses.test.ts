import { describe, expect, it } from "vitest";

import { dashboardPath, dashboardUrl, hubOrigin, sameSelection, selectionFromUrl } from "../../src/shared/addresses.js";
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
