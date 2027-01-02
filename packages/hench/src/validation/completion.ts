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
 * The plain words that open a command, the assignments skipped between them, and
 * the rest of it. An allowlist, because a credential can sit behind any flag,
 * inside quotes or in an assignment, where no redaction rule can find them all.
 */
function openingWords(command: string): { words: string; assignments: string; rest: string } {
  const text = command.trim();
  let at = 0;
  const take = (pattern: RegExp): string | undefined => {
    pattern.lastIndex = at;
    const match = pattern.exec(text)?.[0];
    if (match !== undefined) at += match.length;
    return match;
  };

  let words = "";
  let assignments = "";
  let operator = "";
  // True until the command being read has its first word: assignments may still come.
  let opening = true;
  while (at < text.length) {
    if (take(/\s+/y)) continue;
    const assignment = opening && take(ASSIGNMENT);
    if (assignment) {
      assignments += `${assignment} `;
      continue;
    }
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
  return { words, assignments, rest: text.slice(at) };
}

/** The failed command as the reason names it, with "…" for what is left out. */
function nameCommand(command: string): string {
  const { words, rest } = openingWords(command);
  if (!words) return "the configured test command";
  // A token with a known shape can still be a plain word.
  return `\`${redactSecrets(words)}${rest && " …"}\``;
}

/** One word of a shell command, with its quoted parts. */
const SHELL_WORD = /(?:"(?:[^"\\]|\\[^])*"|'[^']*'|\\[^]|[^\s\\;&|<>()])+/g;
/** A part of such a word: in double quotes, in single quotes, escaped, or one bare character. */
const WORD_PART = /"((?:[^"\\]|\\[^])*)"|'([^']*)'|\\([^])|[^]/g;

/** A shell word as the command receives it, and whether the shell fills in part of it. */
function readWord(word: string): { text: string; filled: boolean } {
  let filled = false;
  const text = word.replace(WORD_PART, (part: string, double?: string, single?: string, escaped?: string) => {
    const literal = single ?? escaped;
    if (literal !== undefined) return literal;
    if (/[$`]/.test((double ?? part).replace(/\\[^]/g, ""))) filled = true;
    return double?.replace(/\\(["\\$`])/g, "$1") ?? part;
  });
  return { text, filled };
}

/** What the hidden part of a command holds that its output may repeat. */
interface HiddenParts {
  /** Literal values: words that are not flags, and what a flag or a name holds. */
  values: Set<string>;
  /** Flags with one dash, as written and by their first letter alone. */
  shortFlags: Set<string>;
  /** Flags with one dash whose value the shell fills in, and whether it is attached to the flag. */
  filledFlags: Map<string, boolean>;
}

/** Long, with a letter and a digit, and not a path, a file name or the words of a test name. */
function looksSecret(value: string): boolean {
  return value.length >= 8 && /[A-Za-z]/.test(value) && /\d/.test(value) && !/[/.\s]/.test(value);
}

function hiddenParts(command: string): HiddenParts {
  const values = new Set<string>();
  const shortFlags = new Set<string>();
  const filledFlags = new Map<string, boolean>();
  const addValue = (value: string): void => {
    if (/[A-Za-z0-9]/.test(value)) values.add(value);
  };

  /** The word before this one, when it was a flag with one dash and no value. */
  let flagBefore: string | undefined;
  for (const [word] of command.matchAll(SHELL_WORD)) {
    const { text, filled } = readWord(word);
    const flag = /^-[A-Za-z][\w-]*/.exec(text)?.[0];
    if (flag) shortFlags.add(flag).add(flag.slice(0, 2));
    if (filled) {
      if (flag) filledFlags.set(flag, text.charAt(flag.length) !== "=");
      else if (flagBefore) filledFlags.set(flagBefore, false);
    } else {
      // `NAME=value` or `--flag=value`, but not the `=` that ends base64.
      const assigned = /^[\w.-]+=(?=[^=])([^]*)$/.exec(text)?.[1];
      if (assigned !== undefined) addValue(assigned);
      else if (flag) addValue(text.slice(2));
      else if (!text.startsWith("--")) addValue(text);
    }
    if (/\s/.test(text)) {
      // Quoted text can be a command, as for `sh -c`, or hold a secret among other words.
      const isCommand = /(?:^|\s)--?[A-Za-z]/.test(text);
      const inner = hiddenParts(text);
      for (const value of inner.values) if (isCommand || looksSecret(value)) values.add(value);
      for (const name of inner.shortFlags) shortFlags.add(name);
      for (const [name, attached] of inner.filledFlags) filledFlags.set(name, attached);
    }
    flagBefore = flag === text ? flag : undefined;
  }
  return { values, shortFlags, filledFlags };
}

/**
 * The line npm and pnpm print before the command: `> name@version script`, with
 * the directory after it from pnpm, or `> script` for a package without a name.
 */
const PACKAGE_BANNER = /^> (?:\S{1,214}@(?:\d\S{0,255})? \S+(?: (?:\/|[A-Za-z]:[\\/]).*)?|\S+)$/;

/**
 * Shortens printed lines that repeat the command, whose name leaves out what
 * may be a credential. A command that a runner echoes is cut where its own name
 * would be, and at the first value the name leaves out. Any other line is cut at
 * a long flag the name leaves out, at a short one with a value after it, and at
 * a value that looks like a secret.
 */
function commandShortener(command: string): (line: PrintedLine, previous: string) => PrintedLine {
  const { assignments, rest: hidden } = openingWords(command);
  const { values, shortFlags, filledFlags } = hiddenParts(hidden);
  // No runner echoes assignments, so the `1` of `CI=1` is nothing to look for.
  const secrets = [...values, ...hiddenParts(assignments).values].filter(looksSecret);
  const longFlags = new Set(hidden.match(/(?<![\w-])--[A-Za-z][\w-]*/g));

  return (line, previous) => {
    const { text, positions } = line;
    let codes: Set<number> | undefined;
    /** A word starts or ends here: at other text, or where a terminal code may have stood for a space. */
    const isEdge = (at: number): boolean =>
      !/[\w-]/.test(text.charAt(at)) || !/[\w-]/.test(text.charAt(at - 1)) || (codes ??= new Set(positions)).has(at);
    const isWord = (at: number, end: number): boolean => isEdge(at) && isEdge(end);

    let cut = text.length;
    /** Moves the cut to the first `part` that `counts`, given where it starts and ends. */
    const cutAt = (part: string, counts: (at: number, end: number) => boolean, from = 0): void => {
      for (let at = text.indexOf(part, from); at !== -1 && at < cut; at = text.indexOf(part, at + 1)) {
        if (counts(at, at + part.length)) cut = at;
      }
    };
    for (const secret of secrets) cutAt(secret, () => true);

    if (text.startsWith("$ ") || (text.startsWith("> ") && PACKAGE_BANNER.test(previous.trimEnd()))) {
      for (const value of values) cutAt(value, isWord, 2);
      const { words, rest } = openingWords(text.slice(2, cut));
      const leftOut = rest !== "" || cut < text.length;
      return { ...line, shown: text.slice(0, 2) + words + (leftOut ? (words ? " …" : "…") : "") };
    }

    const hasMore = (end: number): boolean => text.slice(end).trim() !== "";
    for (const flag of longFlags) cutAt(flag, (at, end) => isWord(at, end) && hasMore(end));
    for (const [flag, attached] of filledFlags) {
      cutAt(flag, (at, end) => isEdge(at) && (attached || isEdge(end)) && hasMore(end));
    }
    if (shortFlags.size > 0) {
      /** Where the last value on this line starts. */
      let lastValue = -1;
      for (const value of values) {
        let at = text.lastIndexOf(value);
        while (at > lastValue && !isWord(at, at + value.length)) at = at === 0 ? -1 : text.lastIndexOf(value, at - 1);
        lastValue = Math.max(lastValue, at);
      }
      const holdsValue = (end: number): boolean =>
        [...values].some((value) => text.startsWith(value, end) && isEdge(end + value.length));
      for (const flag of shortFlags) {
        cutAt(flag, (at, end) => isEdge(at) && ((isEdge(end) && lastValue >= end) || holdsValue(end)));
      }
    }

    if (cut === text.length) return line;
    const kept = text.slice(0, cut).trimEnd();
    return { text: kept, positions: positions.filter((at) => at < cut), shown: kept ? `${kept} …` : "…" };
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
