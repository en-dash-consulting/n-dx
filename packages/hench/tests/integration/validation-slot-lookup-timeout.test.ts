/**
 * runLookup against a real process that outlives its timeout.
 *
 * This stops a real process, and waits for its group to go, which is what it
 * tests; on a slow run that wait polls, so it is not a unit test. The unit
 * tier checks the same mapping with a faked `exec` result
 * (tests/unit/process/validation-slot-dir.test.ts).
 */
import { describe, it, expect } from "vitest";
import { runLookup } from "../../src/process/validation-slot-dir.js";

const node = process.execPath;

describe("runLookup with a real process", () => {
  it("reports a timeout as failed, never as missing or an exit", async () => {
    const run = await runLookup(node, ["-e", "setTimeout(() => {}, 30000)"], 200);
    expect(run.kind).toBe("failed");
    if (run.kind === "failed") expect(run.reason).toMatch(/timed out/);
  });
});
