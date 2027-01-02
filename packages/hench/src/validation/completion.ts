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
/** Cursor moves to the right, which a terminal shows as a gap. */
const CURSOR_FORWARD = /(?:(?:\x1b\[|\x9b)[0-9]*C)+/g;
const KEY_BLOCK = /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----[^]*?-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/g;

/** How many code positions of one output are checked, from the end. */
const MAX_CHECKED_CODES = 4_000;
/** How much of the line after and before a code is redacted to judge it. */
const CHARS_AFTER_CODE = 200;
const CHARS_BEFORE_CODE = 12;
/** Makes the redactor look for AWS secrets; the `;` keeps it from being read as a value. */
const AWS_CONTEXT = "\n;aws-secret";

/**
 * Part the pieces that are redacted together. Stripped text holds neither
 * character. A rule may look across the first, which is whitespace, as it would
 * across a line break; none looks across the second.
 */
const CHECKED_FROM = "\n\v\n";
const NEXT_OUTPUT = "\n\0\n";

interface PrintedText {
  text: string;
  /** Earlier text was left out. */
  cut: boolean;
}

/** Text without its terminal codes, and where in it they were. */
function removeCodes(output: string): { text: string; positions: number[] } {
  const positions: number[] = [];
  let removed = 0;
  const text = output
    .replace(/\r\n?/g, "\n")
    .replace(CURSOR_FORWARD, " ")
    .replace(TERMINAL_CODES, (code: string, offset: number) => {
      const at = offset - removed;
      if (positions.at(-1) !== at) positions.push(at);
      removed += code.length;
      return "";
    });
  return { text, positions };
}

/**
 * Printed text without terminal codes, in two parts: what may be shown, and the
 * text before it, whose codes are too many to check.
 *
 * A code can split a secret, or be all that parts it from the text before it.
 * So a code leaves a space only where more is masked without the text before it,
 * and nothing anywhere else.
 */
function stripCodes(output: string): { unchecked: string; checked: string } {
  const { text, positions } = removeCodes(output);
  const between = positions.filter(
    (at) => at > 0 && at < text.length && !/\s/.test(text[at - 1]) && !/\s/.test(text[at]),
  );

  let start = 0;
  if (between.length > MAX_CHECKED_CODES) {
    // From the next line on: the first checked code may split a secret, and the
    // rest of one is not recognised without its start.
    const lineEnd = text.indexOf("\n", between[between.length - MAX_CHECKED_CODES]);
    start = lineEnd < 0 ? text.length : lineEnd + 1;
  }

  // Dots and progress bars repeat the same text after many codes.
  const known = new Map<string, number>();
  const marks = (part: string): number => {
    let count = known.get(part);
    if (count === undefined) {
      count = redactSecrets(part + AWS_CONTEXT).split("[redacted:").length - 1;
      known.set(part, count);
    }
    return count;
  };

  let checked = "";
  let from = start;
  for (const at of between) {
    if (at <= start) continue;
    const next = text.slice(at, at + CHARS_AFTER_CODE).split("\n", 1)[0];
    const alone = marks(next);
    if (alone === 0) continue;
    const before = text.slice(Math.max(0, at - CHARS_BEFORE_CODE), at).split("\n").at(-1)!;
    if (alone <= marks(before + next)) continue;
    checked += `${text.slice(from, at)} `;
    from = at;
  }
  return { unchecked: text.slice(0, start), checked: checked + text.slice(from) };
}

/**
 * Outputs without terminal codes and with their secrets masked.
 *
 * Redacted in one pass, unchecked text included, because what makes a secret
 * recognisable, such as an AWS key id or the start of a private key, can be in
 * another part than the secret.
 */
function stripAndRedact(outputs: string[]): PrintedText[] {
  const stripped = outputs.map(stripCodes);
  const whole = stripped
    .map(({ unchecked, checked }) => unchecked + CHECKED_FROM + checked)
    .join(NEXT_OUTPUT)
    // A key block that runs across parts is masked in each, so none is lost.
    .replace(KEY_BLOCK, (block) =>
      block.split(/(\n[\v\0]\n)/).map((part, i) => (i % 2 ? part : "[redacted:private-key]")).join(""));
  return redactSecrets(whole).split(NEXT_OUTPUT).map((output, i) => ({
    text: output.split(CHECKED_FROM)[1].trim(),
    cut: stripped[i].unchecked !== "",
  }));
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
 * sandbox argv. The run verdict (agent/analysis/run-verdict.ts) recognises it
 * by its "Tests failed: " prefix.
 */
function describeTestFailure(
  command: string,
  timeoutMs: number,
  result: { error: Error; stdout: string; stderr: string },
): TestFailure {
  // Redacted before any cut, which could leave half a secret no pattern matches.
  const [stdout, stderr] = stripAndRedact([result.stdout, result.stderr]);
  return {
    headline: `Tests failed: ${nameCommand(command)} ${describeEnding(result.error, timeoutMs)}.`,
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
