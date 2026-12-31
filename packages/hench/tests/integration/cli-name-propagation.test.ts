/**
 * Integration test — resolved CLI name propagation (Project-Aware CLI Identity).
 *
 * A hench run in a project configured with `cli.name: "myapp"` must receive
 * "myapp" in its rendered prompt context (system prompt + task brief), not
 * the hardcoded default "ndx".
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assembleTaskBrief, formatTaskBrief } from "../../src/agent/planning/brief.js";
import { buildSystemPrompt } from "../../src/agent/planning/prompt.js";
import { DEFAULT_HENCH_CONFIG } from "../../src/schema/v1.js";
import { mockStoreWithDefaults } from "../helpers/index.js";
import { removeTempDirSync } from "../../../../tests/temp-dir.mjs";

describe("cli.name propagation into prompt context", () => {
  let projectDir: string;

  beforeEach(() => {
    projectDir = mkdtempSync(join(tmpdir(), "cli-name-prop-"));
  });

  afterEach(() => {
    removeTempDirSync(projectDir);
  });

  it("renders cli.name='myapp' in the prompt context, not 'ndx'", async () => {
    writeFileSync(join(projectDir, ".n-dx.json"), JSON.stringify({ cli: { name: "myapp" } }));
    const store = mockStoreWithDefaults([
      { id: "t1", title: "Do the thing", status: "pending", level: "task" },
    ]);

    const { brief } = await assembleTaskBrief(store, undefined, { projectDir });
    expect(brief.project.cliName).toBe("myapp");

    const system = buildSystemPrompt(brief.project, DEFAULT_HENCH_CONFIG());
    const briefText = formatTaskBrief(brief);
    expect(system).toContain("myapp");
    expect(system).not.toContain("CLI command: `n-dx`");

    // The CLI name reaches the model through the system prompt only. The brief
    // used to repeat it — along with the project name and both commands — and
    // the pair went out in the same call, so the duplicate was pure cost.
    expect(briefText).not.toContain("CLI:");
  });

  it("defaults to n-dx when the project has no cli.name", async () => {
    const store = mockStoreWithDefaults([
      { id: "t1", title: "Do the thing", status: "pending", level: "task" },
    ]);

    const { brief } = await assembleTaskBrief(store, undefined, { projectDir });
    expect(brief.project.cliName).toBe("n-dx");

    const system = buildSystemPrompt(brief.project, DEFAULT_HENCH_CONFIG());
    expect(system).toContain("CLI command: `n-dx`");
  });
});
