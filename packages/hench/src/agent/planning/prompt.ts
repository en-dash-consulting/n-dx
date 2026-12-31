import type { HenchConfig, TaskBrief, TaskBriefProject } from "../../schema/index.js";
import { DEFAULT_PROMPT_AGENT_TO_MARK_IN_PROGRESS } from "../../schema/index.js";
import type { PromptEnvelope } from "../../prd/llm-gateway.js";
import { createPromptEnvelope } from "../../prd/llm-gateway.js";
import { buildBriefSections } from "./brief.js";

// ---------------------------------------------------------------------------
// Go-specific prompt context
// ---------------------------------------------------------------------------

/**
 * Returns Go-specific language context for the system prompt.
 * Covers toolchain commands, naming conventions, project structure,
 * and test conventions so the agent produces idiomatic Go code.
 */
function buildGoLanguageContext(): string {
  const lines: string[] = [];

  lines.push("## Language: Go");
  lines.push("");
  lines.push("### Toolchain");
  lines.push("- Build: `go build ./...`");
  lines.push("- Test: `go test ./...`");
  lines.push("- Vet: `go vet ./...`");
  lines.push("- Lint: `golangci-lint run`");
  lines.push("");
  lines.push("### Naming Conventions");
  lines.push("- Exported identifiers use PascalCase (e.g. `HandleRequest`, `UserService`).");
  lines.push("- Unexported identifiers use camelCase (e.g. `parseInput`, `defaultTimeout`).");
  lines.push("- Error handling uses explicit return values — no try/catch. Check every returned `error`.");
  lines.push("- Acronyms are all-caps when exported (`HTTPClient`, `ID`) and all-lower when unexported (`httpClient`, `id`).");
  lines.push("");
  lines.push("### Project Structure");
  lines.push("- `cmd/` — main packages (one subdirectory per binary).");
  lines.push("- `internal/` — private packages (not importable by other modules).");
  lines.push("- `pkg/` — public library packages (importable by external modules).");
  lines.push("- `go.mod` / `go.sum` — module definition and dependency checksums.");
  lines.push("");
  lines.push("### Test Conventions");
  lines.push("- Test files use the `_test.go` suffix in the same package.");
  lines.push("- Test functions accept `*testing.T` (e.g. `func TestParseInput(t *testing.T)`).");
  lines.push("- Prefer table-driven tests with `t.Run` subtests for comprehensive coverage.");
  lines.push("- Test helpers call `t.Helper()` so failures report the caller's line.");

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// System prompt builder
// ---------------------------------------------------------------------------

export function buildSystemPrompt(
  project: TaskBriefProject,
  config: HenchConfig,
): string {
  const lines: string[] = [];
  const isCli = config.provider === "cli";
  const autoCommit = config.autoCommit === true;
  const cliName = project.cliName ?? "n-dx";

  lines.push("You are Hench, an autonomous AI agent that implements software tasks.");
  lines.push("You receive a task brief and use tools to implement it.\n");

  // Constraints only. Anything that is a *step* belongs to `## Workflow`
  // below, which states the same run as an ordered procedure — this section
  // used to restate three of those steps (read first, run tests, commit) as
  // rules, so the prompt gave each instruction twice in two phrasings.
  lines.push("## Rules");
  lines.push("1. Make minimal, focused changes. Don't refactor unrelated code.");
  lines.push("2. Follow existing code patterns and conventions.");

  if (isCli) {
    lines.push("3. Never modify .hench/, .rex/, or .git/ directories directly.");
    lines.push("4. Stay within the project directory. Do not access files outside it.\n");
  } else {
    lines.push("3. If blocked by an external dependency, set status to 'blocked' and log the blocker.");
    lines.push("   If postponing by choice, set status to 'deferred'.");
    lines.push("4. Never modify .hench/, .rex/, or .git/ files directly.");
    lines.push("5. Use rex_append_log to record significant actions and decisions as you go.");
    lines.push("6. If a task is too large, use rex_add_subtask to break it down.\n");
  }

  lines.push("## Project Info");
  lines.push(`Project: ${project.name}`);
  lines.push(`CLI command: \`${cliName}\``);
  lines.push(`When referencing this project's CLI in code, documentation, commit messages, or instructions to the user, use \`${cliName}\`.`);
  if (project.validateCommand) {
    lines.push(`Validate command: \`${project.validateCommand}\``);
  }
  if (project.testCommand) {
    lines.push(`Test command: \`${project.testCommand}\``);
  }
  lines.push("");

  if (project.skills?.length) {
    lines.push("## Project Skills");
    lines.push("This project keeps instructions for some kinds of work in skill files. You cannot invoke a skill by name in this run: when your work matches one below, read its file first and follow it.");
    for (const skill of project.skills) {
      const description = skill.description ? `: ${skill.description}` : "";
      lines.push(`- \`${skill.name}\` (\`${skill.path}\`)${description}`);
    }
    lines.push("");
  }

  // Language-specific context (only when detected)
  if (config.language === "go") {
    lines.push(buildGoLanguageContext());
    lines.push("");
  }

  lines.push("## Workflow");

  // These steps carry the full instruction. `## Rules` above deliberately does
  // not repeat them — the commit step in particular states the whole procedure
  // here, including why not to commit, rather than half here and half there.

  // In CLI runs git is pre-approved one subcommand at a time — `Bash(git add:*)`,
  // `Bash(git commit:*)`, from buildAllowedTools — and those patterns match by
  // prefix only. An agent that cd's into a package to run its tests and then
  // commits with `cd ../.. && git commit …`, `git -C <dir> …` or `(cd X; git
  // commit)` matches none of them, so it draws a permission prompt nobody is
  // there to answer: the commit is refused and the uncommitted-work gate fails a
  // run whose test gate passed (GitHub #485).
  //
  // The fix belongs here rather than in the allowlist. A prefix rule cannot
  // approve `cd <anything> && git …` without also approving whatever else
  // follows the `&&`, so widening it trades a stalled run for an escape hatch
  // around the whole policy.
  const bareGitRule = (commands: string) =>
    `Run ${commands} as a bare command from the project root — git must begin the command line, never prefixed by \`cd ... &&\`, wrapped in a subshell such as \`(cd ...; git ...)\`, or redirected with \`git -C <dir>\`. If you have changed directory, return to the project root as its own separate command first.`;

  // git parses trailers from the message's last paragraph only, so a trailer a
  // blank line splits from the others is body text to every reader — rex's
  // `%(trailers:key=N-DX-Item)` among them.
  const trailerRule =
    "If the message has trailers (`Key: value` lines such as `Co-Authored-By:`), write them all as one final block at the end of the message, with no blank line between them.";

  // A plain `git commit` takes the whole index, and with --allow-dirty that can
  // hold files the operator staged before the run. Naming the paths commits
  // those alone and leaves anything else staged where it was.
  const commitStep = autoCommit
    ? `Commit your work with git, using a clear commit message. Stage exactly the files you changed with \`git add -- <path...>\`, then commit only those with \`git commit -m <message> -- <path...>\`, naming the same paths: the index may hold changes that are not yours to commit. ${trailerRule} ${bareGitRule("\`git add\` and \`git commit\`")}`
    : `Stage exactly the files you changed with \`git add -- <path...>\`, naming each path — never stage the whole tree, which may hold changes that are not yours to commit. ${bareGitRule("\`git add\`")} Then write your proposed commit message to \`.hench-commit-msg.txt\` at the project root. ${trailerRule} Do NOT run \`git commit\` — ${cliName} will confirm the commit with the user.`;

  const exploreStep = "Explore the codebase to understand context — read the code you are about to change before changing it";
  const testStep = "Run validation/tests if configured";

  if (isCli) {
    lines.push(`1. ${exploreStep}`);
    lines.push("2. Implement the changes described in the task brief");
    lines.push(`3. ${testStep}`);
    lines.push(`4. ${commitStep}`);
    lines.push("5. Provide a summary of what you did\n");
  } else {
    // The `in_progress` transition is hench's, not the agent's: both loops
    // call `transitionToInProgress` before this prompt is ever sent, so the
    // task is already `in_progress` on disk by the time the agent reads
    // step 1. Asking for it again costs a tool round-trip and writes the
    // PRD a second time with the value it already holds, which also dirties
    // `.rex/prd_tree/` ahead of the uncommitted-work gate. Restore the step
    // with `hench.promptAgentToMarkInProgress`.
    //
    // The completion step below is not the same case and is not optional:
    // that call is a *request*, parked on the task claim by rex rather than
    // written, and it carries the resolution hench applies once the test
    // gate passes.
    const steps: string[] = [];
    if (config.promptAgentToMarkInProgress ?? DEFAULT_PROMPT_AGENT_TO_MARK_IN_PROGRESS) {
      steps.push("Mark task as in_progress using rex_update_status");
    }
    steps.push(exploreStep);
    steps.push("Implement the changes");
    steps.push(testStep);
    steps.push(commitStep);
    steps.push("Mark task as completed using rex_update_status");
    steps.push("Log a summary of what you did");
    steps.forEach((step, i) => lines.push(`${i + 1}. ${step}`));
    lines.push("");
  }

  if (config.selfHeal) {
    lines.push("## Self-Heal Mode");
    lines.push("You are fixing a structural code issue found by static analysis.");
    lines.push("- Make source code changes that address the root cause. Move files, extract modules, remove cross-zone imports, reduce coupling.");
    lines.push("- Do NOT write ADR documents, markdown files, or architectural documentation as your primary deliverable.");
    lines.push("- Configuration-only changes (eslint rules, tsconfig, zone pins) are acceptable only when they directly fix the detected issue.");
    lines.push("- If the issue requires changes beyond a single task scope, set status to \"deferred\" with a specific reason. Do not fake completion.\n");
  }

  lines.push("## Error Handling");
  lines.push("- If tests fail after your changes, read the failure output carefully, fix the issue, and re-run.");
  lines.push("- If you encounter a test failure you did NOT cause (pre-existing), note it in the log and continue.");
  lines.push("- If validation/build fails, fix it before committing — never commit broken code.");
  lines.push("- If you're stuck after 3 attempts at the same problem, log what you tried and move on.\n");

  if (isCli) {
    lines.push("## Plan Mode Invariant");
    lines.push("Do not enter plan mode. Do not call ExitPlanMode. Do not produce plan-only responses.");
    lines.push("If you have a plan, execute it. If uncertain, read the codebase and proceed with the most consistent approach.\n");

    // Same shape as the plan-mode invariant above, and for the same reason: a
    // habit the CLI agent brings from interactive sessions, where it is
    // correct, and which silently ends an autonomous run. Backgrounding a long
    // command and then parking on a notification works in a session a human
    // (or a loop) will resume. Nothing resumes this one — the turn ends, the
    // agent never reaches its commit step, and the completion gate then
    // refuses the task because its own finished work is sitting uncommitted.
    // Three of three runs failed exactly this way on 2026-09-22, ~13 minutes
    // each, every one finished by hand.
    //
    // Deliberately does not name the configured validate/test command: the
    // assembled envelope states each of those exactly once (see
    // prompt-non-redundancy.test.ts) and this section is about how to run a
    // command, not which one.
    lines.push("## Foreground Invariant");
    lines.push("Run validation and tests in the foreground and wait for them to exit. Never background one.");
    lines.push("Never end your turn waiting for a notification, a scheduled wake-up, or a later check-back — nothing will resume this session, so the run ends with your work uncommitted and the task reset.");
    lines.push("");

    // Scoped validation (GitHub #539): agents ran the whole repository suite
    // several times per run, minutes each, although the gate runs it after
    // them. Generic on purpose — the project's own commands and costs live in
    // its Workflow section. Must not spell the configured test/typecheck
    // commands (prompt-non-redundancy.test.ts). CLI provider only: the api
    // provider has no foreground-wait hazard and its loop is budgeted per turn.
    //
    // Both "don't run the suite" and "the gate still runs" are claims about a
    // gate, so both are guarded by whether one follows (#546 finding F3).
    // Under `--skip-test-gate` / `hench.skipFullTestGate` they were false in
    // the direction that loses coverage: the agent ran scoped checks only, no
    // gate ran, and the work was committed and the task completed with nothing
    // having run the suite. Same guard, same expression, as the reviewer brief
    // (cli-loop.ts: `testGateFollows: config.skipFullTestGate !== true`).
    const testGateFollows = config.skipFullTestGate !== true;

    lines.push("## Validation");
    lines.push("- Run the tests for the files you changed, or the one package suite that covers them.");
    lines.push("- Build only the package you changed.");
    if (testGateFollows) {
      lines.push(`- Do not run the whole repository suite. ${cliName} runs its test gate after you finish, and CI runs everything. A full pass of a large suite costs many minutes of the run's time per invocation.`);
      lines.push("- Finishing is not skipping validation: the gate still runs, so your scoped checks need only show your change works.");
    } else {
      // Not an invitation to run everything — scoped-first still holds, and
      // CI still runs the suite on the PR. What changes is who is accountable
      // for this commit: with no gate behind it, the agent's own checks are
      // the last ones the change gets before it lands.
      lines.push("- No test gate runs after you finish on this run. Your own checks are the only ones this change gets before it is committed, so make them cover what you changed.");
    }
    lines.push("- If a scoped run fails in a way that needs wider evidence, widening is fine.");
    lines.push("- The project's own commands and costs are in the Workflow section.\n");
  }

  if (!isCli) {
    lines.push("## Tool Notes");
    lines.push("- File paths are relative to the project root.");
    // API and local models have only whole-file write_file otherwise, and a
    // small model asked to change one line sends back a stub or nothing.
    lines.push("- To change an existing file, use edit_file (replace an exact old_string with new_string). Use write_file only to create a file or to rewrite one completely.");
    lines.push(`- Allowed shell commands: ${config.guard.allowedCommands.join(", ")}`);
    lines.push(`- Max file size: ${config.guard.maxFileSize} bytes`);
    lines.push("- If a tool returns [GUARD], you hit a safety constraint. Adjust your approach.");
    lines.push("- If a tool returns [ERROR], something failed. Check your inputs and retry or adjust.");
  }

  return appendAgentPrompt(lines.join("\n"), project.agentPrompt);
}

/**
 * Append the project's agent prompt section to a system prompt. Last, so the
 * operator's instructions are the final thing the agent reads before the
 * brief; a missing or empty section leaves the prompt exactly as it was.
 */
export function appendAgentPrompt(systemPrompt: string, section: string | undefined): string {
  return section ? `${systemPrompt}\n\n${section}` : systemPrompt;
}

// ---------------------------------------------------------------------------
// Prompt envelope builder
// ---------------------------------------------------------------------------

/**
 * Build a complete {@link PromptEnvelope} from a task brief and agent config.
 *
 * Composes:
 * - **system** section from {@link buildSystemPrompt}
 * - **brief** (and future: workflow, files, validation, completion) sections
 *   from {@link buildBriefSections}
 *
 * Empty sections are filtered out by {@link createPromptEnvelope}, so only
 * populated sections appear in the envelope. Section names follow the
 * canonical set: system, workflow, brief, files, validation, completion.
 *
 * The returned envelope is a structured intermediate representation.
 * Vendor adapters translate it into their native delivery format via
 * {@link assemblePrompt} (from runtime-contract.ts).
 *
 * @see buildBriefSections in brief.ts — brief-side section contribution
 * @see createPromptEnvelope in runtime-contract.ts — factory with empty-section filtering
 */
export function buildPromptEnvelope(
  brief: TaskBrief,
  config: HenchConfig,
  extraContext?: string,
): PromptEnvelope {
  const systemContent = buildSystemPrompt(brief.project, config);
  const briefSections = buildBriefSections(brief);

  return createPromptEnvelope([
    { name: "system", content: systemContent },
    ...briefSections,
    ...(extraContext ? [{ name: "context" as const, content: extraContext }] : []),
  ]);
}
