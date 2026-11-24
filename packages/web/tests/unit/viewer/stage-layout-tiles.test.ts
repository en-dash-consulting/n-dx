// @vitest-environment jsdom
/**
 * The Plan stage picks its tile set from the PRD layout in project status. A
 * failed status poll (null) must keep the set on screen: swapping it unmounts
 * the open tile and loses its state.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ProjectStatus } from "../../../src/viewer/components/index.js";

let status: Pick<ProjectStatus, "rex"> | null = null;

vi.mock("../../../src/viewer/components/index.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/viewer/components/index.js")>()),
  useProjectStatus: () => status,
}));

import { StagePage } from "../../../src/viewer/views/stage-pages.js";
import { ProductPage } from "../../../src/viewer/views/product-pages.js";
import { buildValidViews } from "../../../src/shared/index.js";
import { tilesForLayout } from "../../../src/viewer/views/stages.js";

const withLayout = (layout: "v1" | "v2") => ({ rex: { layout } }) as unknown as Pick<ProjectStatus, "rex">;

let root: HTMLElement;

function mount() {
  act(() => {
    render(h(StagePage, {
      stage: "plan",
      validViews: buildValidViews(null),
      navigateTo: () => {},
      renderView: (v) => h("div", { class: `view-${v}` }),
    }), root);
  });
}

const tiles = () => [...root.querySelectorAll("[data-tile]")].map((e) => e.getAttribute("data-tile"));
/** Tiles drawing their content: not the placeholders that hold a slot before the layout is known. */
const live = () => [...root.querySelectorAll("[data-tile]:not([data-pending])")].map((e) => e.getAttribute("data-tile"));

beforeEach(() => {
  status = null;
  root = document.createElement("div");
  document.body.appendChild(root);
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) })));
});

afterEach(() => {
  render(null, root);
  root.remove();
  vi.unstubAllGlobals();
});

describe("Plan tiles before the first status", () => {
  // Tiles are keyed by panel when they have one: Create's glance band and product areas.
  const V2_ONLY = ["plan-glance", "plan-flow", "plan-areas"];

  it("mounts no v2-only tile with null status, only its placeholder, then a v1 status", () => {
    status = null;
    mount();
    // Every Create part is v2-only now that the lifecycle band is gone: only placeholders draw.
    expect(live()).toEqual([]);
    for (const v of V2_ONLY) {
      expect(live()).not.toContain(v);
      expect(root.querySelector(`[data-tile="${v}"][data-pending]`)).not.toBeNull();
    }
    // The tile's placeholder says it is loading; a band's holds its slot empty.
    expect(root.querySelector('[data-tile="plan-areas"][data-pending] [role=status]')?.textContent).toBe("Loading...");
    expect(root.querySelector('[data-tile="plan-glance"][data-pending]')?.textContent).toBe("");
    expect(root.querySelector(".view-product, .view-changes")).toBeNull();

    status = withLayout("v1");
    mount();
    expect(tiles()).toContain("prd");
    // v1 keeps a Product tile (its tabs lead to Requirements), not the v2 glance or areas.
    expect(tiles()).toContain("product");
    for (const v of V2_ONLY) expect(tiles()).not.toContain(v);
  });

  it("brings the v2 tiles in once status says v2", () => {
    status = null;
    mount();
    status = withLayout("v2");
    mount();
    for (const v of V2_ONLY) expect(live()).toContain(v);
    expect(root.querySelector("[data-pending]")).toBeNull();
  });

  it("holds the product areas slot under its own title until the layout is known", () => {
    status = null;
    mount();
    const areas = root.querySelector('[data-tile="plan-areas"]')!;
    expect(areas.hasAttribute("data-pending")).toBe(true);
    expect(areas.querySelector(".stage-tile-title")?.textContent).toBe("Product areas");

    status = withLayout("v2");
    mount();
    expect(root.querySelector('[data-tile="plan-areas"]')?.hasAttribute("data-pending")).toBe(false);
  });

  it("draws the tiles in their v2 order while the layout loads, so nothing moves when it lands", () => {
    status = null;
    mount();
    const loading = tiles();
    status = withLayout("v2");
    mount();
    expect(loading).toEqual(tiles());
    // The glance, How work moves, then the product areas.
    expect(loading).toEqual(["plan-glance", "plan-flow", "plan-areas"]);
  });

  it("shows Tasks, and no tile that says to migrate, when status arrives with no PRD", () => {
    status = { rex: { exists: false } } as unknown as Pick<ProjectStatus, "rex">;
    mount();
    // Tasks carries the "no PRD yet" empty state; Product would say to run migrate.
    expect(tiles()).toContain("prd");
    for (const v of V2_ONLY) expect(tiles()).not.toContain(v);
  });

  it("brings the v2 tiles in once a PRD appears", () => {
    status = { rex: { exists: false } } as unknown as Pick<ProjectStatus, "rex">;
    mount();
    status = { rex: { exists: true, layout: "v2" } } as unknown as Pick<ProjectStatus, "rex">;
    mount();
    for (const v of V2_ONLY) expect(tiles()).toContain(v);
  });
});

describe("Plan on a v1 project", () => {
  it("reaches Requirements through the Product tile's tabs", async () => {
    status = withLayout("v1");
    const fetched: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      fetched.push(url);
      const body = url === "/api/rex/product" ? { layout: "v1" }
        : url === "/api/rex/requirements/coverage" ? { byCategory: {}, byValidationType: {}, byPriority: {} }
        : url === "/api/rex/requirements/traceability" ? { matrix: [] }
        : {};
      return { ok: true, status: 200, json: async () => body };
    }));
    await act(async () => {
      render(h(StagePage, {
        stage: "plan",
        validViews: buildValidViews(null),
        navigateTo: () => {},
        renderView: (v) => (v === "product" ? h(ProductPage, null) : h("div", { class: `view-${v}` })),
      }), root);
    });
    expect(tiles()).toContain("product");

    const tab = await vi.waitFor(() => {
      const t = [...root.querySelectorAll<HTMLButtonElement>('[data-tile="product"] [aria-label="Product views"] [role="tab"]')]
        .find((b) => b.textContent === "Requirements");
      expect(t).toBeDefined();
      return t!;
    });
    await act(async () => { tab.click(); });
    await vi.waitFor(() => expect(fetched).toContain("/api/rex/requirements/coverage"));
  });
});

describe("Plan tiles across a failed status poll", () => {
  it("keeps the v1 tiles when status drops to null after a v1 load", () => {
    status = withLayout("v1");
    mount();
    const v1 = tiles();
    expect(v1).toContain("prd");
    expect(v1).not.toContain("plan-areas");

    status = null;
    mount();
    expect(tiles()).toEqual(v1);
  });

  it("keeps the v2 tiles when status drops to null after a v2 load", () => {
    status = withLayout("v2");
    mount();
    const v2 = tiles();
    expect(v2).toContain("plan-areas");

    status = null;
    mount();
    expect(tiles()).toEqual(v2);
  });
});

describe("tilesForLayout", () => {
  // Plan's process band once sat first and was v2-only; the v1 tiles must take
  // the first v2-only grid tile's slot, not the band's, or they land before
  // Describe a change (bf824ba4).
  it("puts the v1 tiles in the first v2-only grid tile's slot, skipping a v2-only band above the grid", () => {
    const def = {
      tiles: [
        { view: "plan", panel: "process", band: true, v2Only: true },
        { view: "plan", panel: "capture" },
        { view: "product", v2Only: true },
        { view: "plan", panel: "plan-health" },
      ],
      v1Tiles: [{ view: "prd" }, { view: "product", panel: "requirements" }],
    } as unknown as Parameters<typeof tilesForLayout>[0];
    const keys = (layout: "v1" | "v2") => tilesForLayout(def, layout).map((t) => t.panel ?? t.view);
    expect(keys("v1")).toEqual(["capture", "prd", "requirements", "plan-health"]);
    expect(keys("v2")).toEqual(["process", "capture", "product", "plan-health"]);
  });
});
