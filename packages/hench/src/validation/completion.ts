import { exec } from "../process/exec.js";
import { execRepoShellCmd } from "../guard/sandbox.js";
import { redactSecrets, repoCommandEnv } from "../prd/llm-gateway.js";
import { withTestMaxWorkers } from "../process/test-workers.js";
import { runInValidationSlot, type ValidationSlotRunOptions } from "../process/validation-run.js";
import { BOOKKEEPING_PATHS } from "../store/paths.js";
import { discoverChangedFiles } from "./changed-files.js";

/**
 * Result of completion validation.
 *
 * The agent must produce meaningful changes before a task can be
 * marked complete. This prevents false completion claims where
 * the agent says it's done but didn't actually change anything.
 */
export interface CompletionValidationResult {
  valid: boolean;
  hasChanges: boolean;
  diffSummary?: string;
  reason?: string;
  testsRan?: boolean;
  testsPassed?: boolean;
}

export interface CompletionValidationOptions {
  /** Shell command to run tests (e.g. "npm test"). */
  testCommand?: string;
  /** Timeout for git/test commands in ms. Default: 30_000. */
  timeout?: number;
  /** Commit hash captured before the agent started. Diff against this instead of HEAD. */
  startingHead?: string;
  /** When true, reject completions that only modify documentation files. */
  selfHeal?: boolean;
  /** Untracked paths present before the run; not counted as the run's changes. */
  baselineUntracked?: string[];
  /**
   * The task is a parent whose children are all completed (see
   * `isFinalizeReadyParent`). Its work landed with its children, so an empty
   * diff completes it instead of being refused.
   */
  finalizeReadyParent?: boolean;
  /** `hench.testGate.maxWorkers`: sets `NDX_TEST_MAX_WORKERS` for the test run. */
  testMaxWorkers?: number;
  /** `hench.testGate.hostSlot`: run the test command inside the host-wide validation slot. */
  validationSlot?: ValidationSlotRunOptions;
}

const DEFAULT_TIMEOUT = 30_000;

/** How much of each output stream a failure reason keeps, from the end. */
const MAX_STREAM_CHARS = 4_000;

/** How the test command ended, from the error `exec` attaches to a launched command. */
function describeEnding(error: Error, timeoutMs: number): string {
  const { code, signal } = error as { code?: string | number; signal?: string };
  if (code === "ETIMEDOUT") return `timed out: it was stopped at the ${timeoutMs / 1000}s time limit`;
  if (code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return "was stopped for exceeding the output limit";
  if (signal) return `was killed by ${signal}`;
  return typeof code === "number" ? `exited with code ${code}` : "ended abnormally";
}

/**
 * A leading `NAME=value`, quoted values with spaces included. A value whose end
 * takes a shell parser to find (`$(…)`, backticks, `${X:-…}`, `$'…'`) does not
 * match, so {@link nameCommand} stops there.
 */
const ASSIGNMENT =
  /\w+=(?:"(?:[^"\\`$]|\\.|\$\{\w+\}|\$(?![({]))*"|'[^']*'|\\.|\$\{\w+\}|\$(?![({'"])|[^\s"'\\`$;&|<>(){}])*(?=\s|$)/sy;
/**
 * A word with no quote, flag or other shell syntax, and not `user:password@host`,
 * which {@link redactSecrets} masks only behind some `scheme://` forms.
 */
const PLAIN_WORD = /(?!-|[\w@%+:,./-]*:[\w@%+:,./-]+@)[\w@%+:,./-]+(?=\s|;|&&|\||$)/y;
const OPERATOR = /&&|\|\||;|\|/y;

/**
 * The failed command as the reason names it: the plain words that open it, and
 * "…" for the rest. An allowlist, because a credential can sit behind any flag,
 * inside quotes or in an assignment, where no redaction rule can find them all.
 */
function nameCommand(command: string): string {
  const text = command.trim();
  let at = 0;
  const take = (pattern: RegExp): string | undefined => {
    pattern.lastIndex = at;
    const match = pattern.exec(text)?.[0];
    if (match !== undefined) at += match.length;
    return match;
  };

  let name = "";
  let operator = "";
  // True until the command being read has its first word: assignments may still come.
  let opening = true;
  while (at < text.length) {
    if (take(/\s+/y) || (opening && take(ASSIGNMENT))) continue;
    const word = take(PLAIN_WORD);
    if (word) {
      name += operator + (name ? " " : "") + word;
      operator = "";
      opening = false;
      continue;
    }
    const next = opening ? undefined : take(OPERATOR);
    if (!next) break;
    operator = next === ";" ? next : ` ${next}`;
    opening = true;
  }
  if (!name) return "the configured test command";
  // A token with a known shape can still be a plain word.
  return `\`${redactSecrets(name)}${at < text.length ? " …" : ""}\``;
}

/**
 * Terminal codes, as ECMA-48 defines them: hyperlinks and titles (OSC), colours
 * and cursor moves (CSI), other escapes, then any control character left except
 * newline and tab. An unfinished code loses only its opening, never the text
 * after it, and no part can rescan what another start already read.
 */
const TERMINAL_CODES = new RegExp(
  [
    /(?:\x1b\]|\x9d)[^\x07\x1b\x9c\x9d\n]*(?:\x07|\x1b\\|\x9c)/,
    /(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]/,
    /\x1b[ -/]*[0-~]/,
    /[^\P{Cc}\n\t]/u,
  ].map((part) => part.source).join("|"),
  "gu",
);
/** The private key blocks {@link redactSecrets} masks: its only rule that removes lines. */
const KEY_BLOCK = /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----[^]*?-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/g;
const KEY_MARK = "[redacted:private-key]";

/**
 * Printed text without terminal codes and with its secrets masked.
 *
 * A code can split a secret, or be all that parts it from the text before it.
 * So the text is redacted twice, with the codes removed and with a space for
 * them, and each line comes from the copy that masked more of it. A key block
 * is first masked line by line, which keeps the lines of both copies in step.
 *
 * Known limit: when one line holds both a split secret and one a code parts
 * from text, the end of the split one can still show.
 */
function stripAndRedact(output: string): string {
  const text = output.replace(/\r\n?/g, "\n");
  const removed = text.replace(TERMINAL_CODES, "");
  if (removed === text) return redactSecrets(text);

  // One space for a run of codes: a long run of spaces is slow to redact.
  const spaced = text.replace(TERMINAL_CODES, "\0").replace(/\0+/g, " ");
  const redactLines = (copy: string): string[] =>
    redactSecrets(copy.replace(KEY_BLOCK, (key) => key.replace(/^.*$/gm, KEY_MARK))).split("\n");
  // A key block outranks any number of other marks, so a masked block never comes back.
  const masked = (line: string): number =>
    line.split("[redacted:").length + (line.includes(KEY_MARK) ? output.length : 0);

  const spacedLines = redactLines(spaced);
  return redactLines(removed)
    .map((line, i) => (masked(spacedLines[i]) > masked(line) ? spacedLines[i] : line))
    .join("\n")
    .replace(/(\[redacted:private-key\])(?:\n\1)+/g, "$1");
}

/** One labelled stream, cut to its end; empty when nothing was printed. */
function streamSection(label: string, output: string): string[] {
  // Redacted before the cut, which could leave half a secret no pattern matches.
  const text = stripAndRedact(output).trim();
  if (!text) return [];
  if (text.length <= MAX_STREAM_CHARS) return [`${label}:`, text];
  // A cut inside a surrogate pair leaves its second half at the start.
  const tail = text.slice(-MAX_STREAM_CHARS).replace(/^[\uDC00-\uDFFF]/, "");
  return [`${label} (cut to the last ${MAX_STREAM_CHARS} characters):`, tail];
}

/**
 * Why a launched test command failed: one fixed line, then both streams.
 *
 * The first line never holds printed text or `error.message`, which embeds the
 * sandbox argv. The run verdict (agent/analysis/run-verdict.ts) recognises the
 * line by its "Tests failed: " prefix.
 */
function describeTestFailure(
  command: string,
  timeoutMs: number,
  result: { error: Error; stdout: string; stderr: string },
): string {
  return [
    `Tests failed: ${nameCommand(command)} ${describeEnding(result.error, timeoutMs)}.`,
    ...streamSection("stdout", result.stdout),
    ...streamSection("stderr", result.stderr),
  ].join("\n");
}

/**
 * Git pathspec excludes for the human-readable diff summary.
 *
 * Built from {@link BOOKKEEPING_PATHS}, the same list the verdict uses, so the
 * summary cannot name a different set of files than the gate counted. It used
 * to be three hand-written entries — `.rex`, `.hench`, `.hench-commit-msg.txt`
 * — which hid `.rex/workflow.md` from the summary even once the gate started
 * counting it, so a run whose only work was the workflow reported an empty
 * diff.
 *
 * Trailing slashes are stripped: a pathspec names a directory without one, and
 * `:(exclude).rex/prd_tree/` matches nothing. Decoration only — the verdict
 * comes from {@link discoverChangedFiles}, which also applies
 * `isHenchRuntimeArtifact` and gets the repo-relative prefix for free by being
 * resolved against `projectDir`.
 */
const BOOKKEEPING_EXCLUDES = [
  ...BOOKKEEPING_PATHS.map((path) => `:(exclude)${path.replace(/\/$/, "")}`),
  ":(exclude).hench-commit-msg.txt",
  ":(exclude).ndx-commit-msg.txt",
];

/**
 * Validate that a task produced meaningful changes before completion.
 *
 * Checks:
 * 1. The run must have changed at least one file (committed during the run,
 *    modified, or newly created — via {@link discoverChangedFiles}, so
 *    `.rex/`/`.hench/` bookkeeping and pre-existing untracked files are not
 *    counted; hench itself dirties the task's PRD file on every run, and
 *    without the exclusion every run "has changes" and this check is vacuous)
 * 2. If a test command is provided, it must exit successfully
 */
export async function validateCompletion(
  projectDir: string,
  options?: CompletionValidationOptions,
): Promise<CompletionValidationResult> {
  const timeout = options?.timeout ?? DEFAULT_TIMEOUT;
  const diffRef = options?.startingHead ?? "HEAD";

  // What did the run actually change? Shares the gate's discovery so the two
  // checks cannot disagree about what counts. `undefined` means git could not
  // answer (not a repo, unknown baseline) — completion cannot be validated
  // without evidence, so it stays a rejection, as it always has been here.
  const changed =
    (await discoverChangedFiles({
      projectDir,
      startingHead: options?.startingHead,
      baselineUntracked: options?.baselineUntracked,
      timeout,
    })) ?? [];

  if (changed.length === 0) {
    if (options?.finalizeReadyParent) {
      return {
        valid: true,
        hasChanges: false,
        diffSummary: "none — every child is completed, so this run only closes the parent",
      };
    }
    return {
      valid: false,
      hasChanges: false,
      reason: "No changes detected in git diff. Task must produce meaningful changes to be marked complete.",
    };
  }

  // Human-readable summary: the diff stat for tracked changes, plus any new
  // files a diff can never show. Decoration only — the verdict came from
  // `changed` above.
  const { stdout: diffOutput } = await exec(
    "git",
    ["diff", "--stat", diffRef, "--", ".", ...BOOKKEEPING_EXCLUDES],
    { cwd: projectDir, timeout },
  );
  const stat = diffOutput.trim();
  const newFiles = changed.filter((f) => !stat.includes(f));
  const diffSummary =
    [stat, ...newFiles.map((f) => ` ${f} (new)`)].filter(Boolean).join("\n") ||
    changed.join(", ");

  // In self-heal mode, reject completions that only modify documentation files
  if (options?.selfHeal) {
    const allDocs = changed.every(
      (f) => /\.(md|adr\.\w+|txt)$/i.test(f) || f.startsWith("docs/"),
    );
    if (allDocs) {
      return {
        valid: false,
        hasChanges: true,
        diffSummary,
        reason: "Self-heal mode requires source code changes. Only documentation files were modified.",
      };
    }
  }

  // Run tests if configured
  if (options?.testCommand) {
    const testCommand = options.testCommand;
    // Agent-written tests: confined like the agent's own run_command.
    const slotRun = await runInValidationSlot(options.validationSlot, (withSlot) =>
      execRepoShellCmd(
        testCommand,
        withSlot({ cwd: projectDir, timeout, env: withTestMaxWorkers(repoCommandEnv(projectDir), options.testMaxWorkers) }),
      ));
    // Only an interrupted slot wait lands here (a slot that cannot be taken
    // runs the command without it). Fails closed: nothing was tested.
    if (!slotRun.ok) {
      return {
        valid: false,
        hasChanges: true,
        diffSummary,
        testsRan: false,
        testsPassed: false,
        reason: `Tests did not run: ${slotRun.error}`,
      };
    }
    const { error: testError, stdout, stderr, launched } = slotRun.value;

    // A command that never launched also arrives here with a non-null `error`,
    // and reporting it as `testsRan: true` / "Tests failed" claimed a verdict on
    // code that was never exercised. Still fails closed — completion cannot be
    // validated without tests — but says which of the two happened.
    if (!launched) {
      return {
        valid: false,
        hasChanges: true,
        diffSummary,
        testsRan: false,
        testsPassed: false,
        reason:
          `Tests could not be executed — the command was never launched ` +
          `(${testError?.message ?? "spawn failed"})`,
      };
    }

    if (testError) {
      return {
        valid: false,
        hasChanges: true,
        diffSummary,
        testsRan: true,
        testsPassed: false,
        reason: describeTestFailure(testCommand, timeout, { error: testError, stdout, stderr }),
      };
    }

    return {
      valid: true,
      hasChanges: true,
      diffSummary,
      testsRan: true,
      testsPassed: true,
    };
  }

  return {
    valid: true,
    hasChanges: true,
    diffSummary,
  };
}

/**
 * Format a validation result as a human-readable string.
 */
export function formatValidationResult(result: CompletionValidationResult): string {
  const lines: string[] = [];

  if (result.hasChanges) {
    lines.push(`Changes detected: ${result.diffSummary ?? "yes"}`);
  } else if (result.valid) {
    lines.push(`Changes: ${result.diffSummary ?? "none"}`);
  } else {
    lines.push(result.reason ?? "No changes detected");
  }

  if (result.testsRan) {
    lines.push(result.testsPassed ? "Tests: passed" : `Tests failed: ${result.reason ?? "unknown error"}`);
  }

  return lines.join("\n");
}
