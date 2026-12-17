import { describe, expect, it, vi } from "vitest";

import { QuitGate, type QuitWork } from "../../src/main/quit-gate.js";

function deferred() {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup(over: Partial<QuitWork> = {}) {
  const step = deferred();
  const work = { installing: false, quitNeedsWork: true, beforeQuit: vi.fn(() => step.promise), ...over };
  const resume = vi.fn();
  const onFailure = vi.fn();
  return { step, work, resume, gate: new QuitGate(onFailure), onFailure };
}

describe("QuitGate", () => {
  it("lets a quit through when nothing needs doing", () => {
    const { gate, work, resume } = setup({ quitNeedsWork: false });
    expect(gate.handle(work, resume)).toBe(false);
    expect(work.beforeQuit).not.toHaveBeenCalled();
  });

  it("holds further quits while the step runs, and runs it once", async () => {
    const { gate, work, resume, step } = setup();
    expect(gate.handle(work, resume)).toBe(true);
    expect(gate.handle(work, resume)).toBe(true);
    expect(gate.handle(work, resume)).toBe(true);
    expect(work.beforeQuit).toHaveBeenCalledTimes(1);
    expect(resume).not.toHaveBeenCalled();
    step.resolve();
    await vi.waitFor(() => expect(resume).toHaveBeenCalledTimes(1));
  });

  it("quits once the step has finished", async () => {
    const { gate, work, resume, step } = setup();
    gate.handle(work, resume);
    step.resolve();
    await vi.waitFor(() => expect(resume).toHaveBeenCalled());
    expect(gate.handle(work, resume)).toBe(false);
    expect(work.beforeQuit).toHaveBeenCalledTimes(1);
  });

  it("quits once the step has failed, and reports the failure", async () => {
    const { gate, work, resume, step, onFailure } = setup();
    gate.handle(work, resume);
    const err = new Error("stop refused");
    step.reject(err);
    await vi.waitFor(() => expect(resume).toHaveBeenCalled());
    expect(onFailure).toHaveBeenCalledWith(err);
    expect(gate.handle(work, resume)).toBe(false);
  });

  it("never holds quitAndInstall", async () => {
    const { gate, work, resume } = setup({ installing: true });
    expect(gate.handle(work, resume)).toBe(false);
    expect(work.beforeQuit).not.toHaveBeenCalled();
  });
});
