import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { removeTempDir } from "../../../../tests/temp-dir.mjs";

vi.mock("../../src/process/exec.js", () => ({
  exec: vi.fn(async () => ({ stdout: " src/foo.ts | 5 +++--\n", stderr: "", exitCode: 0, error: null, launched: true })),
  execStdout: vi.fn(async () => ""),
}));
vi.mock("../../src/guard/sandbox.js", () => ({ execRepoShellCmd: vi.fn() }));

import { execRepoShellCmd } from "../../src/guard/sandbox.js";
import { resolveStore } from "../../src/prd/rex-gateway.js";
import { formatValidationResult, validateCompletion } from "../../src/validation/completion.js";

it("the rex log keeps a failed test command's ending and the end of each stream", async () => {
  const long = (name: string): string => `${`\x1b[33m${name}\x1b[0m:line\n`.repeat(600)}${name} end`;
  vi.mocked(execRepoShellCmd).mockResolvedValue({
    stdout: long("out"),
    stderr: long("err"),
    exitCode: 1,
    error: Object.assign(new Error("Command failed"), { code: 1 }),
    launched: true,
  });
  const detail = formatValidationResult(await validateCompletion("/project", { testCommand: "npm run auth:test" }));
  expect(detail.length).toBeLessThanOrEqual(1600);

  const dir = await mkdtemp(join(tmpdir(), "hench-failed-test-log-"));
  try {
    await mkdir(join(dir, "prd_tree"));
    const store = await resolveStore(dir);
    await store.appendLog({ timestamp: "2027-01-01T10:00:00.000Z", event: "completion_rejected", detail });
    const entry = JSON.parse(await readFile(join(dir, "execution-log.jsonl"), "utf-8")) as { detail: string };
    expect(entry.detail).toContain("\nTests failed: exited with code 1. Command: `npm run auth:");
    expect(entry.detail).toMatch(/\nout end\nstderr [^]*\nerr end$/);
  } finally {
    await removeTempDir(dir);
  }
});
