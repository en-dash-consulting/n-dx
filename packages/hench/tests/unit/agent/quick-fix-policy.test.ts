import { describe, it, expect } from "vitest";

/**
 * The quick review's fix session edits and runs checks, but hench owns the
 * commit: its Claude tools grant no git subcommand that stages or commits.
 */

import { quickFixPolicy } from "../../../src/agent/lifecycle/cli-loop.js";
import { buildAllowedTools } from "../../../src/agent/lifecycle/adapters/claude-cli-adapter.js";
import { DEFAULT_EXECUTION_POLICY } from "../../../src/prd/llm-gateway.js";
import type { ExecutionPolicy } from "../../../src/prd/llm-gateway.js";

const policy = (over: Partial<ExecutionPolicy>): ExecutionPolicy => ({ ...DEFAULT_EXECUTION_POLICY, ...over });
const tools = (p: ExecutionPolicy) => buildAllowedTools(p.allowedCommands, p.allowedGitSubcommands);

describe("quickFixPolicy", () => {
  it("keeps the run's read-only git subcommands and withholds add and commit", () => {
    const run = policy({ allowedCommands: ["npm", "git"], allowedGitSubcommands: ["status", "add", "commit", "diff", "log"] });
    const granted = tools(quickFixPolicy(run));
    expect(granted).toEqual(expect.arrayContaining(["Bash(npm:*)", "Bash(git status:*)", "Bash(git diff:*)", "Bash(git log:*)"]));
    expect(granted).not.toContain("Bash(git add:*)");
    expect(granted).not.toContain("Bash(git commit:*)");
    // The run's own grant is untouched.
    expect(tools(run)).toContain("Bash(git commit:*)");
  });

  it("withholds the baseline's add and commit when the guard names no subcommands", () => {
    const granted = tools(quickFixPolicy(policy({ allowedCommands: ["git"], allowedGitSubcommands: [] })));
    expect(granted.filter((t) => t.startsWith("Bash(git "))).not.toHaveLength(0);
    expect(granted).not.toContain("Bash(git add:*)");
    expect(granted).not.toContain("Bash(git commit:*)");
  });

  it("drops git altogether when the run grants no read-only subcommand, never widening to the baseline", () => {
    const fix = quickFixPolicy(policy({ allowedCommands: ["npm", "git"], allowedGitSubcommands: ["add", "commit"] }));
    expect(fix.allowedCommands).toEqual(["npm"]);
    expect(tools(fix).some((t) => t.startsWith("Bash(git"))).toBe(false);
  });
});
