// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { h, render } from "preact";
import { ReorganizePanel, proposalMovePreview } from "../../../src/viewer/components/prd-tree/reorganize-panel.js";

const REFUSAL =
  'Reorganize apply rewrites the whole PRD tree and refuses to run on branch "feature/x"';

const PROPOSALS = {
  structural: {
    proposals: [
      { id: 1, type: "merge", description: "Merge duplicates", risk: "low", confidence: 0.9, items: ["a", "b"] },
    ],
  },
  llm: [],
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function waitFor<T>(find: () => T | null | undefined): Promise<T> {
  for (let i = 0; i < 50; i++) {
    const found = find();
    if (found) return found;
    await new Promise((r) => setTimeout(r, 0));
  }
  throw new Error("timed out waiting for element");
}

describe("ReorganizePanel apply refusal", () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
  });

  afterEach(() => {
    render(null, root);
    root.remove();
    vi.unstubAllGlobals();
  });

  function stubFetch(applyResponse: () => Response) {
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      url === "/api/rex/reorganize/apply" ? applyResponse() : json(200, PROPOSALS)));
  }

  async function errorAfterClicking(selector: string): Promise<string | null> {
    render(h(ReorganizePanel, { open: true, onClose: () => {} }), root);
    await waitFor(() => root.querySelector(".reorg-card"));
    if (selector === ".reorg-btn-primary") {
      root.querySelector<HTMLInputElement>(".reorg-checkbox")!.click();
      await waitFor(() => root.querySelector(".reorg-card-selected"));
    }
    root.querySelector<HTMLButtonElement>(selector)!.click();
    return (await waitFor(() => root.querySelector(".reorg-error"))).textContent;
  }

  it("shows the branch-guard refusal for Apply selected", async () => {
    stubFetch(() => json(409, { error: REFUSAL }));
    expect(await errorAfterClicking(".reorg-btn-primary")).toContain('branch "feature/x"');
  });

  it("shows the branch-guard refusal for Apply all low-risk", async () => {
    stubFetch(() => json(409, { error: REFUSAL }));
    expect(await errorAfterClicking(".reorg-btn-secondary")).toContain('branch "feature/x"');
  });

  it("falls back to the status when the body carries no error", async () => {
    stubFetch(() => new Response("not json", { status: 500 }));
    expect(await errorAfterClicking(".reorg-btn-secondary")).toBe("Apply failed (500)");
  });
});

describe("ReorganizePanel move visuals", () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
  });

  afterEach(() => {
    render(null, root);
    root.remove();
    vi.unstubAllGlobals();
  });

  const MOVES = {
    structural: {
      proposals: [
        {
          id: 1, type: "move", description: "Move orphaned feature", reason: "Feature is at root level.",
          risk: "low", confidence: 0.7, items: ["feat-login", "epic-auth"],
          move: {
            itemId: "feat-login", itemTitle: "Login form", itemType: "feature",
            fromParentId: null, fromParentTitle: null,
            toParentId: "epic-auth", toParentTitle: "User authentication",
          },
        },
        { id: 2, type: "merge", description: "Merge duplicates", risk: "low", confidence: 0.9, items: ["a", "b"] },
      ],
    },
    llm: [
      {
        id: "r1", action: "reparent", reason: "Belongs with billing",
        move: {
          itemId: "t1", itemTitle: "Invoice export", itemType: "task",
          fromParentId: "f1", fromParentTitle: "Dashboard", toParentId: "f2", toParentTitle: "Billing",
        },
      },
    ],
  };

  async function renderPanel(): Promise<HTMLElement[]> {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, MOVES)));
    render(h(ReorganizePanel, { open: true, onClose: () => {} }), root);
    await waitFor(() => root.querySelector(".reorg-card-llm"));
    return [...root.querySelectorAll<HTMLElement>(".reorg-card")];
  }

  it("draws the item, its current parent and its new parent for a structural move", async () => {
    const [move] = await renderPanel();
    const figure = move.querySelector(".pp")!;
    expect(figure.getAttribute("data-relation")).toBe("move");
    expect(figure.querySelector(".pp-source .pp-title")!.textContent).toBe("Login form");
    expect(figure.querySelector(".pp-from .pp-title")!.textContent).toBe("(top level)");
    expect(figure.querySelector(".pp-target .pp-title")!.textContent).toBe("User authentication");
    expect(figure.querySelector(".pp-why")!.textContent).toContain("Feature is at root level.");
  });

  it("names the action on each move", async () => {
    const [move, , reparent] = await renderPanel();
    expect(move.querySelector(".reorg-move-action")!.textContent).toBe("Move to User authentication");
    expect(reparent.querySelector(".reorg-move-action")!.textContent).toBe("Move to Billing");
  });

  it("draws an LLM reparent from its old parent to its new one", async () => {
    const [, , reparent] = await renderPanel();
    expect(reparent.querySelector(".pp-from .pp-title")!.textContent).toBe("Dashboard");
    expect(reparent.querySelector(".pp-target .pp-title")!.textContent).toBe("Billing");
    expect(reparent.querySelector(".pp-why")!.textContent).toContain("Belongs with billing");
  });

  it("keeps the affected-items line for a proposal that moves nothing", async () => {
    const [, merge] = await renderPanel();
    expect(merge.querySelector(".pp")).toBeNull();
    expect(merge.querySelector(".reorg-affected")!.textContent).toBe("Affects: a, b");
  });
});

describe("proposalMovePreview", () => {
  it("draws nothing for a move with no target yet", () => {
    expect(proposalMovePreview({
      itemId: "f", itemTitle: "Orphan", itemType: "feature",
      fromParentId: null, fromParentTitle: null, toParentId: null, toParentTitle: null,
    })).toBeNull();
  });
});
