// @vitest-environment jsdom
/**
 * A start refused at the sandbox gate says where the switch is and offers to
 * make the change (0384a3be).
 *
 * The refusal (409 with `sandboxGate`) stays on screen with the ways forward
 * and one button. The button opens a dialog that names the file, says whether
 * it is created, shows the setting and what it means; only the dialog's
 * confirm button posts. The run is not started: the operator starts again.
 *
 * @see packages/web/src/viewer/components/sandbox-gate-offer.ts
 * @see packages/web/tests/integration/server/routes-hench-sandbox-off.test.ts — the server side
 */

import { describe, it, expect, afterEach, vi } from "vitest";
import { h } from "preact";
import { act } from "preact/test-utils";
import { SandboxGateOffer, sandboxGateOf, sandboxOffNotice } from "../../../src/viewer/components/sandbox-gate-offer.js";
import { StartTaskButton } from "../../../src/viewer/components/start-task-button.js";
import { parseHenchExecution } from "../../../src/viewer/hooks/use-active-operations.js";
import { renderToDiv, cleanupRenderedDiv } from "../../helpers/preact-test-support.js";
import { savedPrep, stubStartFetch } from "../../helpers/start-task-fetch.js";

const FILE = "D:\\work\\demo\\.n-dx.local.json";
const GATE = {
  reason: "no sandbox backend for win32",
  localFile: FILE,
  fileExists: false,
  tracked: false,
  snippet: '"sandbox": { "mode": "off" }',
  command: "ndx config sandbox.mode off .",
  env: "NDX_SANDBOX=off",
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

async function click(el: HTMLElement | null | undefined): Promise<void> {
  expect(el).toBeTruthy();
  await act(async () => { el!.click(); });
  await settle();
}

const openButton = () => root!.querySelector<HTMLButtonElement>(".sandbox-gate-btn");
const dialog = () => root!.querySelector<HTMLElement>('[role="dialog"]');
const confirmButton = () => root!.querySelector<HTMLButtonElement>(".sandbox-gate-confirm");

describe("SandboxGateOffer", () => {
  it("names the command, and writes nothing until the dialog is confirmed", async () => {
    const request = vi.fn(async () => ({ ok: true, status: 200, data: { localFile: FILE, created: true } }));
    const onTurnedOff = vi.fn();
    root = renderToDiv(h(SandboxGateOffer, { gate: GATE, request, onTurnedOff }));

    expect(root.querySelector(".sandbox-gate-ways")!.textContent).toContain("ndx config sandbox.mode off .");
    expect(dialog()).toBeNull();

    await click(openButton());
    expect(request).not.toHaveBeenCalled();
    const text = dialog()!.textContent!;
    expect(text).toContain(`This creates ${FILE} with the setting "sandbox": { "mode": "off" }`);
    expect(text).toContain("full user permissions");
    expect(text).toContain("ndx config sandbox.mode on .");
    expect(confirmButton()!.textContent).toBe("Turn off and create the file");

    await click(confirmButton());
    expect(request).toHaveBeenCalledWith("/api/hench/sandbox/off", { confirm: true });
    expect(onTurnedOff).toHaveBeenCalledWith({ localFile: FILE, created: true });
    expect(dialog()).toBeNull();
  });

  it("says the file is updated when it exists, and Cancel writes nothing", async () => {
    const request = vi.fn();
    root = renderToDiv(h(SandboxGateOffer, { gate: { ...GATE, fileExists: true }, request, onTurnedOff: () => {} }));
    await click(openButton());
    expect(dialog()!.textContent).toContain(`This adds ${FILE} the setting`);
    expect(confirmButton()!.textContent).toBe("Turn off and update the file");

    await click([...root.querySelectorAll<HTMLButtonElement>(".sandbox-gate-actions button")].find((b) => b.textContent === "Cancel"));
    expect(dialog()).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it("keeps the dialog and says why when the write is refused", async () => {
    const request = vi.fn(async () => ({ ok: false, status: 409, data: { error: "A run is in progress, so nothing was written." } }));
    const onTurnedOff = vi.fn();
    root = renderToDiv(h(SandboxGateOffer, { gate: GATE, request, onTurnedOff }));
    await click(openButton());
    await click(confirmButton());
    expect(dialog()!.querySelector('[role="alert"]')!.textContent).toBe("A run is in progress, so nothing was written.");
    expect(onTurnedOff).not.toHaveBeenCalled();
  });

  it("offers no button when git tracks the local file, and says what to do instead", () => {
    root = renderToDiv(h(SandboxGateOffer, { gate: { ...GATE, tracked: true }, onTurnedOff: () => {} }));
    expect(openButton()).toBeNull();
    expect(root.textContent).toContain("is tracked by git");
    expect(root.textContent).toContain("NDX_SANDBOX=off");
  });
});

describe("sandboxGateOf", () => {
  it("reads the gate a refusal carries, and nothing from another refusal", () => {
    expect(sandboxGateOf({ error: "x", sandboxGate: GATE })).toEqual(GATE);
    expect(sandboxGateOf({ error: "Task is already being executed" })).toBeNull();
    expect(sandboxGateOf({ sandboxGate: { reason: "x" } })).toBeNull();
  });

  it("is carried by a failed run, which then stays in the tray", () => {
    const base = { taskId: "t-1", taskTitle: "T", startedAt: "2026-12-03T00:00:00Z" };
    expect(parseHenchExecution({ ...base, status: "failed", sandboxGate: GATE }).sandboxGate).toEqual(GATE);
    expect(parseHenchExecution({ ...base, status: "running", sandboxGate: GATE }).sandboxGate).toBeUndefined();
  });
});

describe("Start Working refused at the sandbox gate", () => {
  it("keeps the refusal on screen with the offer, and starts nothing", async () => {
    stubStartFetch({
      prep: savedPrep(),
      execute: { status: 409, body: { error: "Unattended runs execute agent commands inside an OS sandbox, and none is usable here: no sandbox backend for win32. Nothing was started.", sandboxGate: GATE } },
    });
    const onStarted = vi.fn();
    root = renderToDiv(h(StartTaskButton, { taskId: "t-1", onStarted }));
    await click(root.querySelector<HTMLButtonElement>(".start-task-primary"));

    expect(root.querySelector(".start-task-error")!.textContent).toContain("Nothing was started.");
    expect(openButton()!.textContent).toBe("Turn the sandbox off…");
    expect(onStarted).not.toHaveBeenCalled();
  });
});

describe("sandboxOffNotice", () => {
  it("names the file and whether it was created", () => {
    expect(sandboxOffNotice({ localFile: FILE, created: true })).toBe(`Created ${FILE} with the sandbox off. Start again to run.`);
    expect(sandboxOffNotice({ localFile: FILE, created: false })).toBe(`Updated ${FILE} with the sandbox off. Start again to run.`);
  });
});
