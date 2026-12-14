import { describe, expect, it } from "vitest";
import { runEndOutput, runFailureOutput, stderrReason } from "../../../src/server/routes-hench.js";

const WARNING = "Warning: hench config field maxTurns is invalid; using the default";
const ERROR =
  "Error [unexpected error]: Autonomous runs execute agent commands inside an OS sandbox, and none is usable here: " +
  "no sandbox backend for win32. Install the backend (macOS: built in; Linux: bubblewrap), or run attended, or opt out " +
  'explicitly with NDX_SANDBOX=off or "sandbox": { "mode": "off" } in .n-dx.local.json.';
const STDOUT = "Vendor: claude  Model: claude-sonnet-5-5 (configured from llm.claude.model)\nNote: model changed since the last run.";

describe("runFailureOutput", () => {
  it("leads with the error that stopped the run, not a warning before it", () => {
    const output = runFailureOutput(`${WARNING}\n${ERROR}`, STDOUT, 1000);
    expect(output.startsWith(ERROR)).toBe(true);
    expect(output).not.toContain(WARNING);
    expect(output).toContain("Vendor: claude");
  });

  it("keeps the head of a long error", () => {
    const output = runFailureOutput(`${WARNING}\nError: ${"x".repeat(5000)}`, "", 100);
    expect(output).toBe(`Error: ${"x".repeat(93)}`);
  });

  it("keeps lines that follow the error", () => {
    expect(runFailureOutput(`${WARNING}\nError: refused\n  Hint: do this`, "")).toBe("Error: refused\n  Hint: do this");
  });

  it("is the end of both streams when stderr has no error line", () => {
    expect(runFailureOutput(WARNING, STDOUT, 1000)).toBe(runEndOutput(WARNING, STDOUT, 1000));
    expect(runFailureOutput("", "", 1000)).toBe("");
  });
});

describe("stderrReason", () => {
  it("is the whole error when a warning precedes it", () => {
    expect(stderrReason(`${WARNING}\n${ERROR}\n`)).toBe(ERROR);
  });

  it("is the end of stderr when there is no error line", () => {
    expect(stderrReason(`${"w".repeat(400)}\n`)).toBe("w".repeat(300));
  });
});
