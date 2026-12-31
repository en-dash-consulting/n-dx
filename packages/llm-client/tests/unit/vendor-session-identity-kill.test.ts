/**
 * A fork turn whose CLI reports the parent's session id is killed, and the
 * turn settles only after that kill has finished. A kill left running past
 * sendTurn once read the process table during the next test file in the
 * worker, and the unit-tier guard blamed that file for its `ps`.
 *
 * The kill is mocked and held open by the test, so nothing here depends on
 * timing or starts a process.
 */
import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/process-tree.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/process-tree.js")>();
  return { ...actual, terminateProcessTree: vi.fn() };
});

import { terminateProcessTree } from "../../src/process-tree.js";
import { resumeVendorSession } from "../../src/vendor-session.js";

/** A Claude stand-in that reports `sessionId` on its first line, then exits 0 by itself. */
function fakeClaude(sessionId: string): ChildProcess {
  const child = new EventEmitter() as EventEmitter & Record<string, unknown>;
  const stdout = new PassThrough();
  Object.assign(child, {
    pid: undefined,
    stdout,
    stderr: new PassThrough(),
    stdin: { on: () => undefined, end: () => undefined },
    kill: () => true,
  });
  setImmediate(() => {
    stdout.write(JSON.stringify({ type: "system", subtype: "init", session_id: sessionId }) + "\n");
    setImmediate(() => child.emit("close", 0));
  });
  return child as unknown as ChildProcess;
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("a fork turn that reports its parent's id", () => {
  it("settles only after its tree kill has finished", async () => {
    let finishKill!: () => void;
    vi.mocked(terminateProcessTree).mockImplementation(
      () => new Promise((resolve) => { finishKill = () => resolve(undefined as never); }),
    );
    const session = resumeVendorSession("parent", {
      vendor: "claude", binary: "claude", cwd: "/tmp", env: {}, fork: true,
      spawn: () => fakeClaude("parent"),
    });

    let settled = false;
    const pending = session.sendTurn("task");
    void pending.then(() => { settled = true; });
    await flush();

    expect(terminateProcessTree).toHaveBeenCalledTimes(1);
    expect(settled).toBe(false);
    expect(session.state).toBe("running");

    finishKill();
    const result = await pending;

    expect(result.status).toBe("failed");
    expect(result.error).toBe("Fork did not report a distinct child session id");
    expect(result.exitCode).toBe(0);
    expect(result.sessionId).toBeUndefined();
    expect(session.state).toBe("idle");
  });

  it("still settles when the kill throws", async () => {
    vi.mocked(terminateProcessTree).mockImplementation(() => { throw new Error("no process table"); });
    const session = resumeVendorSession("parent", {
      vendor: "claude", binary: "claude", cwd: "/tmp", env: {}, fork: true,
      spawn: () => fakeClaude("parent"),
    });

    const result = await session.sendTurn("task");

    expect(terminateProcessTree).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("failed");
    expect(result.error).toBe("Fork did not report a distinct child session id");
  });
});
