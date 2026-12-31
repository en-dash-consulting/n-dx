/**
 * Track the commands a test starts so its teardown can wait for them.
 *
 * When a test runs out of time, vitest moves on to afterEach while the test
 * body is still awaiting a command. Removing the temp directory then meets a
 * git process that still has it open: EBUSY on Windows (CI jobs 143672056910,
 * 150237229619, 154640775977). Route the test's commands through `run`, and
 * call `settle()` first in afterEach: it refuses new commands and waits for
 * the ones in flight to exit.
 */

import type { ExecOptions, ExecResult } from "@n-dx/llm-client";

export type RunCommand = (cmd: string, args: string[], opts: ExecOptions) => Promise<ExecResult>;

export interface CommandTracker {
  /** Start a command, unless teardown has begun. */
  run: RunCommand;
  /** Refuse new commands, then resolve once every started one has exited. */
  settle: () => Promise<void>;
}

export function trackCommands(start: RunCommand): CommandTracker {
  const inFlight = new Set<Promise<ExecResult>>();
  let closed = false;
  return {
    run(cmd, args, opts) {
      if (closed) {
        return Promise.reject(new Error(`teardown has begun; refusing to start ${cmd} ${args.join(" ")}`));
      }
      const pending = start(cmd, args, opts);
      inFlight.add(pending);
      const forget = () => inFlight.delete(pending);
      pending.then(forget, forget);
      return pending;
    },
    async settle() {
      closed = true;
      await Promise.allSettled([...inFlight]);
    },
  };
}
