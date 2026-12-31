import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTempDirSync } from "../../../../tests/temp-dir.mjs";

const projects: string[] = [];

afterEach(() => {
  for (const dir of projects.splice(0)) {
    removeTempDirSync(dir);
  }
});

describe("rex usage budget exit status", () => {
  it.each([true, false])("reports an exceeded budget with abort=%s", (abort) => {
    const dir = mkdtempSync(join(tmpdir(), "rex-usage-budget-"));
    projects.push(dir);
    mkdirSync(join(dir, ".rex"));
    writeFileSync(join(dir, ".rex", "config.json"), JSON.stringify({
      schema: "rex/v1", project: "test", adapter: "file",
      budget: { tokens: 1, abort },
    }));
    writeFileSync(join(dir, ".rex", "execution-log.jsonl"), JSON.stringify({
      timestamp: new Date().toISOString(), event: "analyze_token_usage",
      detail: JSON.stringify({ calls: 1, inputTokens: 10, outputTokens: 2 }),
    }) + "\n");

    const result = spawnSync(process.execPath, [
      join(import.meta.dirname, "../../dist/cli/index.js"), "usage", dir,
    ], { cwd: dir, encoding: "utf-8", windowsHide: true, timeout: 15_000 });

    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(abort ? 2 : 0);
    if (abort) {
      expect(result.stderr).toContain("NDX_CLI_BUDGET_EXCEEDED");
      expect(result.stderr).toContain("Adjust budget with: n-dx config rex.budget.tokens");
      expect(result.stderr).not.toContain("NDX_CLI_GENERIC");
    } else {
      expect(result.stderr).not.toContain("NDX_CLI_BUDGET_EXCEEDED");
      expect(result.stdout).toContain("12 tokens");
    }
  });
});
