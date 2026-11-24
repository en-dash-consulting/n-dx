// @vitest-environment jsdom
/**
 * Run detail names its task as PRD rows do: the short title, else the title,
 * in the heading and the task link, with the full title as the tooltip.
 */
import { describe, it, expect } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { RunDetailView, type RunDetail } from "../../../src/viewer/views/hench-runs.js";

const RUN: RunDetail = {
  id: "run-1",
  taskId: "task-1",
  taskTitle: "Let shoppers pay with a phone wallet",
  startedAt: "2026-01-01T10:00:00Z",
  status: "completed",
  turns: 1,
  model: "sonnet",
  tokenUsage: { input: 1, output: 1 },
};

function renderRun(run: RunDetail): HTMLDivElement {
  const root = document.createElement("div");
  act(() => { render(h(RunDetailView, { run, onBack: () => {}, navigateTo: () => {} }), root); });
  return root;
}

describe("RunDetailView task name", () => {
  it("shows the task's short title, with the full title as the tooltip", () => {
    const root = renderRun({ ...RUN, taskShortTitle: "Wallets" });
    const heading = root.querySelector(".hench-detail-title-row h2")!;
    expect(heading.textContent).toBe("Wallets");
    expect(heading.getAttribute("title")).toBe("Let shoppers pay with a phone wallet");
    const link = root.querySelector(".hench-detail-task-card .rex-task-link")!;
    expect(link.querySelector(".rex-task-link-title")!.textContent).toBe("Wallets");
    expect(link.getAttribute("title")).toContain("Let shoppers pay with a phone wallet");
  });

  it("falls back to the title", () => {
    const plain = renderRun(RUN).querySelector(".hench-detail-title-row h2")!;
    expect(plain.textContent).toBe("Let shoppers pay with a phone wallet");
    expect(plain.hasAttribute("title")).toBe(false);
  });
});
