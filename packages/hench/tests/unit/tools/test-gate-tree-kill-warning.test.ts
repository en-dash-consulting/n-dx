/**
 * The test gate keeps describeTermination's message and adds a warning when
 * the tree kill could not read the process table, or read it without state.
 */
import { describe, it, expect } from "vitest";
import { withTreeKillWarning } from "../../../src/tools/test-runner.js";

describe("withTreeKillWarning (test gate)", () => {
  const MESSAGE = "`pnpm test` did not finish within 5s and was killed.";

  it("keeps the termination message and adds the warning for an unread table", () => {
    const text = withTreeKillWarning(MESSAGE, {
      table: "unread",
      tableSource: null,
      stateKnown: false,
      failedLookups: [{ command: "ps -A -o pid=,ppid=,state=", reason: "EPERM" }],
      complete: false,
    });
    expect(text.startsWith(`${MESSAGE}\nWarning: `)).toBe(true);
    expect(text).toContain("could not run `ps -A -o pid=,ppid=,state=` (EPERM)");
    expect(text).toContain("Child processes may still be running.");
  });

  it("adds the warning for a table read without process state", () => {
    const text = withTreeKillWarning(MESSAGE, {
      table: "read",
      tableSource: "/usr/sbin/lsof -b -w -a -d cwd -F pRg",
      stateKnown: false,
      failedLookups: [{ command: "ps -A -o pid=,ppid=,state=", reason: "EPERM" }],
      complete: false,
    });
    expect(text).toContain("Warning: ");
    expect(text).toContain("which carries no process state");
    expect(text).toContain("could not run `ps -A -o pid=,ppid=,state=` (EPERM)");
  });

  it("leaves the message alone for a table read with state, or no result", () => {
    expect(
      withTreeKillWarning(MESSAGE, {
        table: "read", tableSource: "ps -A -o pid=,ppid=,state=", stateKnown: true, failedLookups: [], complete: true,
      }),
    ).toBe(MESSAGE);
    expect(withTreeKillWarning(MESSAGE, undefined)).toBe(MESSAGE);
  });
});
