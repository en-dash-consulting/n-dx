import { describe, it, expect } from "vitest";
import type { ExecOptions, ExecResult } from "@n-dx/llm-client";
import { trackCommands } from "../helpers/command-tracker.js";

const done: ExecResult = { stdout: "", stderr: "", exitCode: 0, error: null, launched: true };
const opts: ExecOptions = { cwd: ".", timeout: 1_000 };

/** A command that exits when the test says so. */
function controlled() {
  let exit!: (result: ExecResult) => void;
  let fail!: (err: Error) => void;
  const started: string[] = [];
  const start = (cmd: string) => {
    started.push(cmd);
    return new Promise<ExecResult>((resolve, reject) => {
      exit = resolve;
      fail = reject;
    });
  };
  return { start, started, exit: () => exit(done), fail: (err: Error) => fail(err) };
}

describe("trackCommands", () => {
  it("settles only after the commands in flight exit", async () => {
    const command = controlled();
    const tracker = trackCommands(command.start);
    const running = tracker.run("git", ["status"], opts);

    let settled = false;
    const settling = tracker.settle().then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);

    command.exit();
    await settling;
    expect(settled).toBe(true);
    await expect(running).resolves.toBe(done);
  });

  it("settles after a command that fails, and the caller still sees the failure", async () => {
    const command = controlled();
    const tracker = trackCommands(command.start);
    const running = tracker.run("git", ["status"], opts);
    command.fail(new Error("spawn git ENOENT"));

    await tracker.settle();
    await expect(running).rejects.toThrow("ENOENT");
  });

  it("refuses to start a command once teardown has begun", async () => {
    const command = controlled();
    const tracker = trackCommands(command.start);
    await tracker.settle();

    await expect(tracker.run("git", ["merge-tree"], opts)).rejects.toThrow("teardown has begun; refusing to start git merge-tree");
    expect(command.started).toEqual([]);
  });
});
