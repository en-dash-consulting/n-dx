// @vitest-environment jsdom
/**
 * A start refused because n-dx's config changed since the last run offers
 * Accept changes next to the refusal (c5a4d4c3, decision D2).
 *
 * The refusal (409 `configChanged`, with `paths`) stays on screen with the
 * changed files and one button. The button posts the accept, in the same
 * workspace as the start, and does not start the run: the operator presses
 * Start again. A refused accept (a run holds the config) says why and keeps
 * the button.
 *
 * @see packages/web/src/viewer/components/config-changed-accept.ts
 * @see packages/web/tests/integration/server/routes-hench-config-accept.test.ts — the server side
 */

import { describe, it, expect, afterEach, vi } from "vitest";
import { h } from "preact";
import { act } from "preact/test-utils";
import { StartTaskButton } from "../../../src/viewer/components/start-task-button.js";
import { PrepareTaskModal } from "../../../src/viewer/components/prepare-task-modal.js";
import { renderToDiv, cleanupRenderedDiv } from "../../helpers/preact-test-support.js";
import { savedPrep, stubStartFetch } from "../../helpers/start-task-fetch.js";

const REFUSAL = {
  status: 409,
  body: {
    error: "n-dx's own config changed after the last run ended, and no n-dx command made the change: .mcp.json, .claude/settings.local.json.",
    configChanged: true,
    paths: [".mcp.json", ".claude/settings.local.json"],
    hint: "Review .mcp.json, .claude/settings.local.json. If the change is yours, accept it and start again.",
  },
};

let root: HTMLDivElement | undefined;

afterEach(() => {
  if (root) cleanupRenderedDiv(root);
  root = undefined;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

async function click(el: HTMLElement | null): Promise<void> {
  expect(el).not.toBeNull();
  await act(async () => { el!.click(); });
  await settle();
}

const acceptButton = (scope: ParentNode = root!) =>
  scope.querySelector<HTMLButtonElement>(".config-changed-accept-btn");

describe("Start Working refused because n-dx's config changed", () => {
  it("lists the changed files beside the refusal and offers Accept changes", async () => {
    stubStartFetch({ prep: savedPrep(), execute: REFUSAL });
    const onStarted = vi.fn();
    root = renderToDiv(h(StartTaskButton, { taskId: "t-1", onStarted }));

    await click(root.querySelector<HTMLButtonElement>(".start-task-primary"));

    expect(root.querySelector(".start-task-error")!.textContent).toContain("n-dx's own config changed");
    expect([...root.querySelectorAll(".config-changed-list li")].map((li) => li.textContent))
      .toEqual([".mcp.json", ".claude/settings.local.json"]);
    expect(acceptButton()!.textContent).toBe("Accept changes");
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("accepts through the server in the start's workspace, then asks for Start again without starting", async () => {
    const stub = stubStartFetch({
      prep: savedPrep(),
      execute: REFUSAL,
      accept: { status: 200, body: { accepted: [".mcp.json", ".claude/settings.local.json"], remaining: [] } },
    });
    const onStarted = vi.fn();
    root = renderToDiv(h(StartTaskButton, { taskId: "t-1", onStarted, workspace: "feat" }));
    await click(root.querySelector<HTMLButtonElement>(".start-task-primary"));

    await click(acceptButton());

    expect(stub.accepts()).toHaveLength(1);
    expect(stub.accepts()[0].method).toBe("POST");
    expect(stub.accepts()[0].headers["X-Ndx-Workspace"]).toBe("feat");
    // It names the files it showed: only those are accepted.
    expect(stub.accepts()[0].body).toEqual({ paths: [".mcp.json", ".claude/settings.local.json"] });
    // Accepting is not starting: one execute, and no second one.
    expect(stub.executes()).toHaveLength(1);
    expect(onStarted).not.toHaveBeenCalled();
    expect(acceptButton()).toBeNull();
    expect(root.querySelector(".start-task-error")).toBeNull();
    expect(root.querySelector(".start-task-notice")!.textContent)
      .toBe("Accepted .mcp.json, .claude/settings.local.json as reviewed. Start again to run.");
  });

  it("says why when the accept is refused, and keeps the button", async () => {
    stubStartFetch({
      prep: savedPrep(),
      execute: REFUSAL,
      accept: { status: 409, body: { error: "A run is in progress (pid 4242, started x), so nothing was accepted. Accept after the run ends.", code: "run-in-progress" } },
    });
    root = renderToDiv(h(StartTaskButton, { taskId: "t-1", onStarted: () => {} }));
    await click(root.querySelector<HTMLButtonElement>(".start-task-primary"));

    await click(acceptButton());

    const alerts = [...root.querySelectorAll('[role="alert"]')].map((a) => a.textContent);
    expect(alerts).toContain("A run is in progress (pid 4242, started x), so nothing was accepted. Accept after the run ends.");
    expect(acceptButton()).not.toBeNull();
  });

  it("shows the new list when the files changed again, and accepts that list on the next click", async () => {
    const stub = stubStartFetch({
      prep: savedPrep(),
      execute: REFUSAL,
      accept: {
        status: 409,
        body: {
          error: "n-dx's config changed again since these changes were shown, so nothing was accepted. Review the files listed now, then accept again.",
          code: "config-changed-again",
          configChanged: true,
          paths: [".mcp.json", ".claude/settings.local.json", ".n-dx.json"],
        },
      },
    });
    root = renderToDiv(h(StartTaskButton, { taskId: "t-1", onStarted: () => {} }));
    await click(root.querySelector<HTMLButtonElement>(".start-task-primary"));

    await click(acceptButton());

    expect([...root.querySelectorAll(".config-changed-list li")].map((li) => li.textContent))
      .toEqual([".mcp.json", ".claude/settings.local.json", ".n-dx.json"]);
    expect([...root.querySelectorAll('[role="alert"]')].map((a) => a.textContent).join("\n"))
      .toContain("changed again since these changes were shown");
    expect(acceptButton()).not.toBeNull();

    await click(acceptButton());
    expect(stub.accepts()[1].body).toEqual({ paths: [".mcp.json", ".claude/settings.local.json", ".n-dx.json"] });
  });

  it("does not offer the accept for another refusal", async () => {
    stubStartFetch({ prep: savedPrep(), execute: { status: 409, body: { error: "Task is already being executed" } } });
    root = renderToDiv(h(StartTaskButton, { taskId: "t-1", onStarted: () => {} }));
    await click(root.querySelector<HTMLButtonElement>(".start-task-primary"));
    expect(acceptButton()).toBeNull();
  });
});

describe("the Prepare task modal refused because n-dx's config changed", () => {
  it("offers Accept changes beside the refusal and does not start the run", async () => {
    const stub = stubStartFetch({
      prep: savedPrep(),
      execute: REFUSAL,
      accept: { status: 200, body: { accepted: [".mcp.json"], remaining: [] } },
    });
    const onOpenLive = vi.fn();
    root = renderToDiv(h(PrepareTaskModal, { taskId: "t-1", onClose: () => {}, onOpenLive }));
    await settle();

    const start = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => /^(Execute|Resume)$/.test(b.textContent ?? ""));
    await click(start ?? null);
    expect(document.querySelector(".config-changed-list")!.textContent).toContain(".mcp.json");

    await click(acceptButton(document));
    expect(stub.accepts()).toHaveLength(1);
    expect(onOpenLive).not.toHaveBeenCalled();
    expect(acceptButton(document)).toBeNull();
    expect(document.querySelector(".prep-notice")!.textContent).toBe("Accepted .mcp.json as reviewed. Start again to run.");
  });
});
