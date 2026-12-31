import { describe, it, expect } from "vitest";
import { buildSystemPrompt } from "../../../src/agent/planning/prompt.js";
import { DEFAULT_HENCH_CONFIG } from "../../../src/schema/v1.js";
import type { TaskBriefProject } from "../../../src/schema/v1.js";

describe("buildSystemPrompt", () => {
  const project: TaskBriefProject = {
    name: "test-project",
    validateCommand: "npm run typecheck",
    testCommand: "npm test",
  };

  it("includes agent identity", () => {
    const config = DEFAULT_HENCH_CONFIG();
    const prompt = buildSystemPrompt(project, config);
    expect(prompt).toContain("Hench");
    expect(prompt).toContain("autonomous AI agent");
  });

  it("includes project info", () => {
    const config = DEFAULT_HENCH_CONFIG();
    const prompt = buildSystemPrompt(project, config);
    expect(prompt).toContain("test-project");
    expect(prompt).toContain("npm run typecheck");
    expect(prompt).toContain("npm test");
  });

  it("includes rules", () => {
    const config = DEFAULT_HENCH_CONFIG();
    const prompt = buildSystemPrompt(project, config);
    expect(prompt).toContain("minimal, focused changes");
    expect(prompt).toContain("Follow existing code patterns");
  });

  it("states read-before-changing once, as a workflow step", () => {
    // It was a rule *and* a workflow step, so the prompt said it twice in two
    // phrasings. `## Rules` now holds constraints only; steps live in
    // `## Workflow`.
    const prompt = buildSystemPrompt(project, DEFAULT_HENCH_CONFIG());
    const matches = prompt.match(/read the code you are about to change/gi) ?? [];
    expect(matches).toHaveLength(1);
    expect(prompt).not.toContain("Read existing code before modifying");
  });

  it("handles project without commands", () => {
    const minProject: TaskBriefProject = { name: "bare-project" };
    const config = DEFAULT_HENCH_CONFIG();
    const prompt = buildSystemPrompt(minProject, config);
    expect(prompt).toContain("bare-project");
    expect(prompt).not.toContain("Validate command:");
    expect(prompt).not.toContain("Test command:");
  });

  // ── Plan Mode Invariant regression ──────────────────────────────────────────
  // These tests are the canary: if the no-plan-mode rule is ever removed from
  // buildSystemPrompt, the first test will fail. Do not skip or weaken them.
  describe("plan mode invariant", () => {
    it("cli provider system prompt includes no-plan-mode section", () => {
      const config = { ...DEFAULT_HENCH_CONFIG(), provider: "cli" as const };
      const prompt = buildSystemPrompt(project, config);
      expect(prompt).toContain("Plan Mode Invariant");
      expect(prompt).toContain("ExitPlanMode");
      expect(prompt).toContain("plan-only responses");
    });

    it("plan-mode section absent from api provider (different interaction model)", () => {
      const config = { ...DEFAULT_HENCH_CONFIG(), provider: "api" as const };
      const prompt = buildSystemPrompt(project, config);
      expect(prompt).not.toContain("Plan Mode Invariant");
    });
  });

  // ── Foreground Invariant regression ─────────────────────────────────────────
  // The other canary. Three of three autonomous runs on 2026-09-22 ended with
  // their work uncommitted because the agent backgrounded `pnpm preflight` and
  // parked on a wake-up that nothing in a hench run will ever fire. If this
  // rule leaves buildSystemPrompt, that failure comes back. Do not skip or
  // weaken these.
  describe("foreground invariant", () => {
    it("cli provider system prompt forbids backgrounding and parking", () => {
      const config = { ...DEFAULT_HENCH_CONFIG(), provider: "cli" as const };
      const prompt = buildSystemPrompt(project, config);
      expect(prompt).toContain("Foreground Invariant");
      expect(prompt).toContain("Never background one");
      expect(prompt).toContain("scheduled wake-up");
      expect(prompt).toContain("nothing will resume this session");
    });

    it("tells the agent scoped validation applies and the gate follows, under the project's own CLI name", () => {
      const config = { ...DEFAULT_HENCH_CONFIG(), provider: "cli" as const };
      const prompt = buildSystemPrompt({ ...project, cliName: "widget" }, config);
      expect(prompt).toContain("## Validation");
      expect(prompt).toContain("Run the tests for the files you changed, or the one package suite that covers them.");
      expect(prompt).toContain("Build only the package you changed.");
      expect(prompt).toContain("Do not run the whole repository suite. widget runs its test gate after you finish, and CI runs everything.");
      expect(prompt).toContain("Finishing is not skipping validation");
      expect(prompt).toContain("widening is fine");
    });

    // ── #546 finding F3 ──────────────────────────────────────────────────────
    // Both bullets above are claims about a gate that `--skip-test-gate` /
    // `hench.skipFullTestGate` removes. Left unguarded they told the agent not
    // to run the suite *because* something else would, when nothing would: the
    // run committed and completed the task with the suite never run. The
    // reviewer brief already guards the same claims
    // (cli-loop.ts passes `testGateFollows: config.skipFullTestGate !== true`).
    // Do not drop the guard.
    it("drops the gate-follows claims when the test gate is skipped", () => {
      const config = {
        ...DEFAULT_HENCH_CONFIG(),
        provider: "cli" as const,
        skipFullTestGate: true,
      };
      const prompt = buildSystemPrompt({ ...project, cliName: "widget" }, config);
      expect(prompt).toContain("## Validation");
      expect(prompt).not.toContain("Do not run the whole repository suite");
      expect(prompt).not.toContain("the gate still runs");
    });

    it("tells the agent its own checks are the only ones when the gate is skipped", () => {
      const config = {
        ...DEFAULT_HENCH_CONFIG(),
        provider: "cli" as const,
        skipFullTestGate: true,
      };
      const prompt = buildSystemPrompt({ ...project, cliName: "widget" }, config);
      // The scoped-first bullets survive — skipping the gate is not licence to
      // run everything, it is a reason to make the scoped checks cover the change.
      expect(prompt).toContain("Run the tests for the files you changed, or the one package suite that covers them.");
      expect(prompt).toContain("Build only the package you changed.");
      expect(prompt).toContain("No test gate runs after you finish on this run.");
      expect(prompt).toContain("make them cover what you changed");
      expect(prompt).toContain("widening is fine");
    });

    // The whole section, not fragments: a reworded or dropped bullet on the
    // default path (gate follows) must fail here, whether skipFullTestGate is
    // unset or explicitly false.
    it.each([undefined, false])("keeps the Validation section verbatim when skipFullTestGate is %s", (skipFullTestGate) => {
      const config = {
        ...DEFAULT_HENCH_CONFIG(),
        provider: "cli" as const,
        skipFullTestGate,
      };
      const prompt = buildSystemPrompt({ ...project, cliName: "widget" }, config);
      const start = prompt.indexOf("## Validation");
      expect(start).toBeGreaterThanOrEqual(0);
      const next = prompt.indexOf("\n## ", start + 1);
      const section = next === -1 ? prompt.slice(start) : prompt.slice(start, next);
      expect(section).toBe([
        "## Validation",
        "- Run the tests for the files you changed, or the one package suite that covers them.",
        "- Build only the package you changed.",
        "- Do not run the whole repository suite. widget runs its test gate after you finish, and CI runs everything. A full pass of a large suite costs many minutes of the run's time per invocation.",
        "- Finishing is not skipping validation: the gate still runs, so your scoped checks need only show your change works.",
        "- If a scoped run fails in a way that needs wider evidence, widening is fine.",
        "- The project's own commands and costs are in the Workflow section.\n",
      ].join("\n"));
    });

    it("keeps the gate-follows claims when skipFullTestGate is explicitly false", () => {
      const config = {
        ...DEFAULT_HENCH_CONFIG(),
        provider: "cli" as const,
        skipFullTestGate: false,
      };
      const prompt = buildSystemPrompt({ ...project, cliName: "widget" }, config);
      expect(prompt).toContain("Do not run the whole repository suite. widget runs its test gate after you finish, and CI runs everything.");
      expect(prompt).toContain("Finishing is not skipping validation: the gate still runs");
      expect(prompt).not.toContain("No test gate runs after you finish");
    });

    it("api provider does not get the Validation section (pinned choice)", () => {
      const config = { ...DEFAULT_HENCH_CONFIG(), provider: "api" as const };
      expect(buildSystemPrompt(project, config)).not.toContain("## Validation");
    });

    it("absent from api provider (it drives its own loop; parking is not expressible)", () => {
      const config = { ...DEFAULT_HENCH_CONFIG(), provider: "api" as const };
      const prompt = buildSystemPrompt(project, config);
      expect(prompt).not.toContain("Foreground Invariant");
    });
  });

  describe("cli provider", () => {
    it("omits rex tools from workflow", () => {
      const config = { ...DEFAULT_HENCH_CONFIG(), provider: "cli" as const };
      const prompt = buildSystemPrompt(project, config);
      expect(prompt).not.toContain("rex_update_status");
      expect(prompt).not.toContain("rex_append_log");
    });

    it("omits tool notes section", () => {
      const config = { ...DEFAULT_HENCH_CONFIG(), provider: "cli" as const };
      const prompt = buildSystemPrompt(project, config);
      expect(prompt).not.toContain("## Tool Notes");
      expect(prompt).not.toContain("[GUARD]");
    });

    it("includes simplified workflow", () => {
      const config = { ...DEFAULT_HENCH_CONFIG(), provider: "cli" as const };
      const prompt = buildSystemPrompt(project, config);
      expect(prompt).toContain("Explore the codebase");
      expect(prompt).toContain("Implement the changes");
      expect(prompt).toContain("Provide a summary");
    });
  });

  describe("api provider", () => {
    it("includes rex tools in workflow", () => {
      const config = { ...DEFAULT_HENCH_CONFIG(), provider: "api" as const };
      const prompt = buildSystemPrompt(project, config);
      expect(prompt).toContain("rex_update_status");
      expect(prompt).toContain("completed");
    });

    it("does not ask the agent to mark the task in_progress", () => {
      // hench has already made that transition (transitionToInProgress runs
      // in both loops before the prompt is sent), so the step would be a
      // tool round-trip that rewrites a value already on disk.
      const config = { ...DEFAULT_HENCH_CONFIG(), provider: "api" as const };
      const prompt = buildSystemPrompt(project, config);
      expect(prompt).not.toContain("Mark task as in_progress");
    });

    it("restores the in_progress step when promptAgentToMarkInProgress is set", () => {
      const config = {
        ...DEFAULT_HENCH_CONFIG(),
        provider: "api" as const,
        promptAgentToMarkInProgress: true,
      };
      const prompt = buildSystemPrompt(project, config);
      expect(prompt).toContain("1. Mark task as in_progress using rex_update_status");
    });

    it("keeps the completion step either way, and numbers the steps in sequence", () => {
      // The completion call is a request rex parks on the task claim, not a
      // PRD write, and it carries the resolution - it is not redundant.
      for (const promptAgentToMarkInProgress of [false, true]) {
        const prompt = buildSystemPrompt(project, {
          ...DEFAULT_HENCH_CONFIG(),
          provider: "api" as const,
          promptAgentToMarkInProgress,
        });
        expect(prompt).toContain("Mark task as completed using rex_update_status");

        // Just the Workflow section: other sections carry numbers too.
        const section = prompt.slice(prompt.indexOf("## Workflow"));
        const nextHeading = section.indexOf("## ", "## Workflow".length);
        const workflow = nextHeading === -1 ? section : section.slice(0, nextHeading);
        const numbers = workflow
          .split(/\r?\n/)
          .map((line) => /^(\d+)\. /.exec(line))
          .filter((m): m is RegExpExecArray => m !== null)
          .map((m) => Number(m[1]));

        expect(numbers).toEqual(
          Array.from({ length: promptAgentToMarkInProgress ? 7 : 6 }, (_, i) => i + 1),
        );
      }
    });

    it("distinguishes blocked from deferred in guidance", () => {
      const config = { ...DEFAULT_HENCH_CONFIG(), provider: "api" as const };
      const prompt = buildSystemPrompt(project, config);
      expect(prompt).toContain("blocked");
      expect(prompt).toContain("deferred");
    });

    it("includes allowed commands in tool notes", () => {
      const config = { ...DEFAULT_HENCH_CONFIG(), provider: "api" as const };
      const prompt = buildSystemPrompt(project, config);
      expect(prompt).toContain("## Tool Notes");
      expect(prompt).toContain("npm");
      expect(prompt).toContain("git");
      expect(prompt).toContain("tsc");
    });

    it("includes guard error notes", () => {
      const config = { ...DEFAULT_HENCH_CONFIG(), provider: "api" as const };
      const prompt = buildSystemPrompt(project, config);
      expect(prompt).toContain("[GUARD]");
      expect(prompt).toContain("[ERROR]");
    });
  });
});

describe("buildSystemPrompt — resolved CLI name", () => {
  it("names the project CLI command when cliName is set", () => {
    const config = DEFAULT_HENCH_CONFIG();
    const namedProject: TaskBriefProject = { name: "test-project", cliName: "myapp" };
    const prompt = buildSystemPrompt(namedProject, config);
    expect(prompt).toContain("CLI command: `myapp`");
    expect(prompt).not.toContain("CLI command: `n-dx`");
  });

  it("falls back to n-dx when cliName is absent", () => {
    const config = DEFAULT_HENCH_CONFIG();
    const bare: TaskBriefProject = { name: "test-project" };
    const prompt = buildSystemPrompt(bare, config);
    expect(prompt).toContain("CLI command: `n-dx`");
  });

  it("uses the resolved name in the commit-confirmation rule", () => {
    const config = { ...DEFAULT_HENCH_CONFIG(), autoCommit: false };
    const namedProject: TaskBriefProject = { name: "test-project", cliName: "myapp" };
    const prompt = buildSystemPrompt(namedProject, config);
    expect(prompt).toContain("myapp will confirm the commit");
    expect(prompt).not.toContain("n-dx will confirm the commit");
  });
});

// ── Bare-git instruction (GitHub #485) ────────────────────────────────────────
// Claude CLI pre-approves git by subcommand prefix (`Bash(git add:*)`,
// `Bash(git commit:*)`), and a prefix match only sees the start of the command
// line. An agent that cd's into a package to run its tests and then commits with
// `cd ../.. && git commit …` raises a permission prompt nobody can answer, so
// the commit is refused and the uncommitted-work gate fails a run whose test
// gate passed. The prompt is the fix; widening the allowlist is not.
describe("buildSystemPrompt — bare git instruction", () => {
  const project: TaskBriefProject = { name: "test-project" };

  for (const autoCommit of [true, false]) {
    it(`tells the agent to run git bare from the project root (autoCommit ${autoCommit})`, () => {
      const config = { ...DEFAULT_HENCH_CONFIG(), autoCommit };
      const prompt = buildSystemPrompt(project, config);

      expect(prompt).toContain("bare command from the project root");
      // The three shapes that defeat a prefix match.
      expect(prompt).toContain("cd ... &&");
      expect(prompt).toContain("(cd ...; git ...)");
      expect(prompt).toContain("git -C <dir>");
      // And the recovery when the agent has already moved.
      expect(prompt).toContain("return to the project root");
    });
  }

  it("names both git add and git commit when autoCommit is on", () => {
    const config = { ...DEFAULT_HENCH_CONFIG(), autoCommit: true };
    const prompt = buildSystemPrompt(project, config);
    expect(prompt).toContain("Run `git add` and `git commit` as a bare command");
  });

  it("has the agent commit only the paths it names when autoCommit is on, never the whole index", () => {
    const config = { ...DEFAULT_HENCH_CONFIG(), autoCommit: true };
    const prompt = buildSystemPrompt(project, config);
    expect(prompt).toContain("`git commit -m <message> -- <path...>`, naming the same paths");
  });

  it("names only git add when autoCommit is off, and keeps the staging contract", () => {
    const config = { ...DEFAULT_HENCH_CONFIG(), autoCommit: false };
    const prompt = buildSystemPrompt(project, config);

    expect(prompt).toContain("Run `git add` as a bare command");
    // The bare-git rule must not read as licence to commit here.
    expect(prompt).not.toContain("Run `git add` and `git commit` as a bare command");
    expect(prompt).toContain("Do NOT run `git commit`");
    expect(prompt).toContain(".hench-commit-msg.txt");
  });

  // git parses trailers from the message's last paragraph only. Agent commits
  // that wrote `N-DX-Item: …`, a blank line, then `Co-Authored-By: …` left the
  // item line as body text, invisible to rex's `%(trailers:key=N-DX-Item)`.
  for (const autoCommit of [true, false]) {
    it(`tells the agent to write trailers as one final block (autoCommit ${autoCommit})`, () => {
      const prompt = buildSystemPrompt(project, { ...DEFAULT_HENCH_CONFIG(), autoCommit });
      expect(prompt).toContain("one final block at the end of the message, with no blank line between them");
    });
  }
});
