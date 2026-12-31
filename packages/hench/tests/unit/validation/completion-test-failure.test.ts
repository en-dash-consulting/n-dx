import { describe, it, expect, vi, beforeEach } from "vitest";

/** What `validateCompletion` reports when the configured test command fails. */

vi.mock("../../../src/process/exec.js", () => ({
  exec: vi.fn(),
  execStdout: vi.fn(),
}));
// The real one probes for a sandbox backend, which spawns.
vi.mock("../../../src/guard/sandbox.js", () => ({ execRepoShellCmd: vi.fn() }));

import { exec, execStdout } from "../../../src/process/exec.js";
import { execRepoShellCmd } from "../../../src/guard/sandbox.js";
import { classifyRun } from "../../../src/agent/analysis/run-verdict.js";
import type { RunRecord } from "../../../src/schema/index.js";
import { validateCompletion } from "../../../src/validation/completion.js";

/** Stands in for the sandbox argv that exec's own error message embeds. */
const WRAPPER = "sandbox-exec -p (version 1)(deny default)";

interface Ending {
  code?: string | number;
  signal?: string;
}

async function reasonFor(
  output: { stdout?: string; stderr?: string },
  ending: Ending = { code: 1 },
  testCommand = "npm test",
): Promise<string> {
  vi.mocked(execRepoShellCmd).mockResolvedValue({
    stdout: output.stdout ?? "",
    stderr: output.stderr ?? "",
    exitCode: typeof ending.code === "number" ? ending.code : null,
    error: Object.assign(new Error(`Command failed: ${WRAPPER} ${testCommand}`), ending),
    launched: true,
  });
  const result = await validateCompletion("/project", { testCommand });
  expect(result).toMatchObject({ valid: false, testsRan: true, testsPassed: false });
  return result.reason!;
}

const firstLine = (text: string): string => text.split("\n")[0];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(exec).mockResolvedValue({
    stdout: " src/foo.ts | 5 +++--\n",
    stderr: "",
    exitCode: 0,
    error: null,
    launched: true,
  });
  vi.mocked(execStdout).mockResolvedValue("");
});

describe("failed test command reason", () => {
  it("carries failure text written only to stdout", async () => {
    const reason = await reasonFor({ stdout: "FAIL src/a.test.ts\nexpected 1 to be 2\n" });
    expect(reason).toBe(
      "Tests failed: `npm test` exited with code 1.\nstdout:\nFAIL src/a.test.ts\nexpected 1 to be 2",
    );
  });

  it("holds both streams, labelled, however long each is", async () => {
    const reason = await reasonFor({
      stdout: `${"o".repeat(50_000)}STDOUT END`,
      stderr: `${"e".repeat(50_000)}STDERR END`,
    });
    const [, outLabel, out, errLabel, err] = reason.split("\n");
    expect(outLabel).toBe("stdout (cut to the last 4000 characters):");
    expect(out).toHaveLength(4000);
    expect(out).toMatch(/STDOUT END$/);
    expect(errLabel).toBe("stderr (cut to the last 4000 characters):");
    expect(err).toHaveLength(4000);
    expect(err).toMatch(/STDERR END$/);
  });

  it("does not claim a cut at exactly the limit", async () => {
    const reason = await reasonFor({ stdout: "x".repeat(4000) });
    expect(reason).toContain(`\nstdout:\n${"x".repeat(4000)}`);
  });

  it("does not start a cut stream with half a character", async () => {
    const reason = await reasonFor({ stdout: `a😀${"x".repeat(3999)}` });
    expect(reason.split("\n")[2]).toBe("x".repeat(3999));
  });

  it.each<[string, Ending, string]>([
    ["exit code", { code: 2 }, "exited with code 2"],
    ["time limit", { code: "ETIMEDOUT" }, "timed out: it was stopped at the 30s time limit"],
    ["output limit", { code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" }, "was stopped for exceeding the output limit"],
    ["signal", { signal: "SIGKILL" }, "was killed by SIGKILL"],
  ])("names the ending on a fixed first line: %s", async (_name, ending, words) => {
    const reason = await reasonFor({ stdout: "some output", stderr: "a warning" }, ending);
    expect(firstLine(reason)).toBe(`Tests failed: \`npm test\` ${words}.`);
    expect(reason).toContain("some output");
    expect(reason).toContain("a warning");
    expect(reason).not.toContain(WRAPPER);
  });

  it("is only the first line when the command printed nothing", async () => {
    expect(await reasonFor({})).toBe("Tests failed: `npm test` exited with code 1.");
  });

  it("keeps a multi-line command on the first line", async () => {
    expect(await reasonFor({}, { code: 1 }, "npm run lint &&\n  npm test")).toBe(
      "Tests failed: `npm run lint && npm test` exited with code 1.",
    );
  });

  it("redacts a credential before cutting, so no part of it survives", async () => {
    const secret = `sk-ant-api03-${"A".repeat(80)}`;
    // The cut would fall inside the secret.
    const reason = await reasonFor({ stdout: `${secret} ${"x".repeat(3960)}` });
    expect(reason).not.toContain("AAAA");
  });

  it.each([
    [{ stderr: "401 Unauthorized" }, "npm test"],
    [{ stderr: "Error: rate limit exceeded (429)" }, "npm test"],
    // The command itself matches the vendor sign-in pattern.
    [{ stdout: "expected 200" }, "vitest run tests/login"],
  ])("is not a vendor failure to the run verdict: %o, %s", async (output, command) => {
    const run = {
      id: "run-1",
      taskId: "task-1",
      status: "failed",
      turns: 4,
      toolCalls: [{ turn: 1, tool: "read_file", input: {}, output: "", durationMs: 1 }],
      commits: [{ sha: "a".repeat(40), subject: "feat: work" }],
      error: await reasonFor(output, { code: 1 }, command),
    } as unknown as RunRecord;
    expect(classifyRun({ run, attempt: 1, rexDir: ".rex" }).class).not.toBe("vendor-transient");
  });
});
