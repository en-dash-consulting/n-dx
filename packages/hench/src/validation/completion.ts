import { exec } from "../process/exec.js";
import { execRepoShellCmd } from "../guard/sandbox.js";
import { redactSecrets, repoCommandEnv } from "../prd/llm-gateway.js";
import { withTestMaxWorkers } from "../process/test-workers.js";
import { runInValidationSlot, type ValidationSlotRunOptions } from "../process/validation-run.js";
import { BOOKKEEPING_PATHS } from "../store/paths.js";
import { discoverChangedFiles } from "./changed-files.js";
import { cleanOutputs, type PrintedLine, type PrintedText } from "./printed-output.js";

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
  /** What `reason` is made of when the test command ran and failed. */
  testFailure?: TestFailure;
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
 * match, so {@link openingWords} stops there.
 */
const ASSIGNMENT =
  /\w+=(?:"(?:[^"\\`$]|\\.|\$\{\w+\}|\$(?![({]))*"|'[^']*'|\\.|\$\{\w+\}|\$(?![({'"])|[^\s"'\\`$;&|<>(){}])*(?=\s|$)/sy;
/**
 * A word with no quote, flag or other shell syntax, and not `user:password@host`,
 * which {@link redactSecrets} masks only behind some `scheme://` forms.
 */
const PLAIN_WORD = /(?!-|[\w@%+,./-]*:[\w@%+:,./-]+@)[\w@%+:,./-]+(?=\s|;|&&|\||$)/y;
const OPERATOR = /&&|\|\||;|\|/y;

/**
 * The plain words that open a command, and the rest of it. An allowlist, because
 * a credential can sit behind any flag, inside quotes or in an assignment, where
 * no redaction rule can find them all.
 */
function openingWords(command: string): { words: string; rest: string } {
  const text = command.trim();
  let at = 0;
  const take = (pattern: RegExp): string | undefined => {
    pattern.lastIndex = at;
    const match = pattern.exec(text)?.[0];
    if (match !== undefined) at += match.length;
    return match;
  };

  let words = "";
  let operator = "";
  // True until the command being read has its first word: assignments may still come.
  let opening = true;
  while (at < text.length) {
    if (take(/\s+/y) || (opening && take(ASSIGNMENT))) continue;
    const word = take(PLAIN_WORD);
    if (word) {
      words += operator + (words ? " " : "") + word;
      operator = "";
      opening = false;
      continue;
    }
    const next = opening ? undefined : take(OPERATOR);
    if (!next) break;
    operator = next === ";" ? next : ` ${next}`;
    opening = true;
  }
  return { words, rest: text.slice(at) };
}

/** The failed command as the reason names it, with "…" for what is left out. */
function nameCommand(command: string): string {
  const { words, rest } = openingWords(command);
  if (!words) return "the configured test command";
  // A token with a known shape can still be a plain word.
  return `\`${redactSecrets(words)}${rest && " …"}\``;
}

/** A line of a code frame, `> 12 | expect(x)`, which is not an echoed command. */
const CODE_FRAME = /^> +\d+ +\|/;

/**
 * Shortens printed lines that repeat the command, whose name leaves out what
 * may be a credential: the commands a runner echoes, and any line from the
 * first flag that the name leaves out.
 */
function commandShortener(command: string): (line: PrintedLine, previous: string) => PrintedLine {
  const flags = [...new Set(openingWords(command).rest.match(/(?<![\w-])--?[A-Za-z][\w-]*/g))];
  // Longest first, as one may open another.
  const anyFlag = flags.length > 0 && new RegExp(flags.sort((a, b) => b.length - a.length).join("|"), "g");

  return (line, previous) => {
    const { text, positions } = line;
    // npm and pnpm print the package on one "> " line and the command on the next.
    if (text.startsWith("$ ") || (text.startsWith("> ") && previous.startsWith("> ") && !CODE_FRAME.test(text))) {
      const { words, rest } = openingWords(text.slice(2));
      return { ...line, shown: text.slice(0, 2) + words + (rest && (words ? " …" : "…")) };
    }
    if (!anyFlag) return line;

    let codes: Set<number> | undefined;
    /** A word starts or ends here: at other text, or where a terminal code may have stood for a space. */
    const isEdge = (at: number): boolean =>
      !/[\w-]/.test(text.charAt(at)) || !/[\w-]/.test(text.charAt(at - 1)) || (codes ??= new Set(positions)).has(at);
    for (const { 0: flag, index } of text.matchAll(anyFlag)) {
      const end = index + flag.length;
      if (!isEdge(index) || !isEdge(end)) continue;
      // A short flag can hold its value: `-pSECRET`.
      const holdsValue = /^-[^-]./.test(flag);
      if (!holdsValue && text.slice(end).trim() === "") continue;
      const kept = text.slice(0, index).trimEnd();
      return { text: kept, positions: positions.filter((at) => at < index), shown: kept ? `${kept} …` : "…" };
    }
    return line;
  };
}

/** What one stream of a failed test command printed. */
interface StreamText extends PrintedText {
  label: string;
}

/** A failed test command: one fixed line, and the streams that printed something. */
interface TestFailure {
  headline: string;
  streams: StreamText[];
}

/** The end of `text`, at most `max` characters. */
function endOf(text: string, max: number): string {
  if (text.length <= max) return text;
  // A cut inside a surrogate pair leaves its second half at the start.
  return text.slice(text.length - max).replace(/^[\uDC00-\uDFFF]/, "");
}

/** One labelled stream, cut to its last `max` characters. */
function streamSection({ label, text, cut }: StreamText, max: number): string {
  const note = cut || text.length > max ? ` (cut to the last ${Math.min(max, text.length)} characters)` : "";
  return `${label}${note}:${text && `\n${endOf(text, max)}`}`;
}

/**
 * Why a launched test command failed.
 *
 * The headline never holds printed text or `error.message`, which embeds the
 * sandbox argv. The ending comes before the command, because redaction of the
 * saved run can take the rest of a line after a word such as `auth:`. The run
 * verdict (agent/analysis/run-verdict.ts) recognises it by its
 * "Tests failed: " prefix.
 */
function describeTestFailure(
  command: string,
  timeoutMs: number,
  result: { error: Error; stdout: string; stderr: string },
): TestFailure {
  // Redacted before any cut, which could leave half a secret no pattern matches.
  const [stdout, stderr] = cleanOutputs([result.stdout, result.stderr], commandShortener(command));
  return {
    headline: `Tests failed: ${describeEnding(result.error, timeoutMs)}. Command: ${nameCommand(command)}.`,
    streams: [{ label: "stdout", ...stdout }, { label: "stderr", ...stderr }]
      .filter(({ text, cut }) => text || cut),
  };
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
      const testFailure = describeTestFailure(testCommand, timeout, { error: testError, stdout, stderr });
      return {
        valid: false,
        hasChanges: true,
        diffSummary,
        testsRan: true,
        testsPassed: false,
        reason: [
          testFailure.headline,
          ...testFailure.streams.map((stream) => streamSection(stream, MAX_STREAM_CHARS)),
        ].join("\n"),
        testFailure,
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

/** Longest formatted test failure: the rex log keeps 2,000 characters, and a caller may add a sentence. */
const MAX_FORMATTED_CHARS = 1_600;
const MAX_FORMATTED_LINE = 300;
/** What a section adds to its text: a line break, its label with the cut note, and another line break. */
const SECTION_CHARS = "\nstdout (cut to the last 0000 characters):\n".length;

/** `text` without its middle when it is longer than `max`. */
function cutMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  const half = Math.floor((max - 3) / 2);
  return `${text.slice(0, half).replace(/[\uD800-\uDBFF]$/, "")} … ${endOf(text, half)}`;
}

/** A test failure that is too long, shortened so that the end of each stream stays. */
function shortenTestFailure(changes: string, { headline, streams }: TestFailure): string {
  const opening = [cutMiddle(changes, MAX_FORMATTED_LINE), cutMiddle(headline, MAX_FORMATTED_LINE)].join("\n");
  const room = MAX_FORMATTED_CHARS - opening.length - streams.length * SECTION_CHARS;
  const total = streams.reduce((sum, { text }) => sum + text.length, 0);
  // An equal share each, and what a shorter stream leaves over.
  const sections = streams.map((stream) =>
    streamSection(stream, Math.max(Math.floor(room / streams.length), room - (total - stream.text.length))));
  return [opening, ...sections].join("\n");
}

/**
 * Format a validation result as a human-readable string. A failed test
 * command's output is shortened; `reason` holds more of it.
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
    const reason = result.reason ?? "unknown error";
    lines.push(
      result.testsPassed ? "Tests: passed" : reason.startsWith("Tests failed:") ? reason : `Tests failed: ${reason}`,
    );
  }

  const text = lines.join("\n");
  return result.testFailure && text.length > MAX_FORMATTED_CHARS
    ? shortenTestFailure(lines[0], result.testFailure)
    : text;
}
