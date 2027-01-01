import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { removeTempDir } from "../../../../../tests/temp-dir.mjs";

/** What `validateCompletion` reports when the configured test command fails. */

vi.mock("../../../src/process/exec.js", () => ({
  exec: vi.fn(),
  execStdout: vi.fn(),
}));
// The real one probes for a sandbox backend, which spawns.
vi.mock("../../../src/guard/sandbox.js", () => ({ execRepoShellCmd: vi.fn() }));

import { exec, execStdout } from "../../../src/process/exec.js";
import { execRepoShellCmd } from "../../../src/guard/sandbox.js";
import { classifyRun } from "../../../src/agent/analysis/run-verdict.js";
import type { RunRecord } from "../../../src/schema/index.js";
import { saveRun } from "../../../src/store/runs.js";
import { validateCompletion } from "../../../src/validation/completion.js";

/** Stands in for the sandbox argv that exec's own error message embeds. */
const WRAPPER = "sandbox-exec -p (version 1)(deny default)";

interface Ending {
  code?: string | number;
  signal?: string;
}

async function reasonFor(
  output: { stdout?: string; stderr?: string },
  ending: Ending = { code: 1 },
  testCommand = "npm test",
): Promise<string> {
  vi.mocked(execRepoShellCmd).mockResolvedValue({
    stdout: output.stdout ?? "",
    stderr: output.stderr ?? "",
    exitCode: typeof ending.code === "number" ? ending.code : null,
    error: Object.assign(new Error(`Command failed: ${WRAPPER} ${testCommand}`), ending),
    launched: true,
  });
  const result = await validateCompletion("/project", { testCommand });
  expect(result).toMatchObject({ valid: false, testsRan: true, testsPassed: false });
  return result.reason!;
}

const firstLine = (text: string): string => text.split("\n")[0];

/** Has the shape of a GitHub token, and is not one. */
const TOKEN = `ghp_${"a1".repeat(18)}`;

function failedRun(error: string): RunRecord {
  return {
    id: "run-1",
    taskId: "task-1",
    taskTitle: "A task",
    startedAt: "2027-01-01T10:00:00.000Z",
    finishedAt: "2027-01-01T10:10:00.000Z",
    status: "failed",
    turns: 4,
    tokenUsage: { input: 10, output: 10 },
    toolCalls: [{ turn: 1, tool: "read_file", input: {}, output: "", durationMs: 1 }],
    model: "sonnet",
    commits: [{ sha: "a".repeat(40), subject: "feat: work" }],
    error,
  };
}

/** `run.error` as the run file on disk holds it. */
async function savedError(reason: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "hench-failed-test-"));
  try {
    await saveRun(dir, failedRun(reason));
    const saved = JSON.parse(await readFile(join(dir, "runs", "run-1.json"), "utf-8")) as RunRecord;
    return saved.error!;
  } finally {
    await removeTempDir(dir);
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(exec).mockResolvedValue({
    stdout: " src/foo.ts | 5 +++--\n",
    stderr: "",
    exitCode: 0,
    error: null,
    launched: true,
  });
  vi.mocked(execStdout).mockResolvedValue("");
});

describe("failed test command reason", () => {
  it("carries failure text written only to stdout", async () => {
    const reason = await reasonFor({ stdout: "FAIL src/a.test.ts\nexpected 1 to be 2\n" });
    expect(reason).toBe(
      "Tests failed: `npm test` exited with code 1.\nstdout:\nFAIL src/a.test.ts\nexpected 1 to be 2",
    );
  });

  it("holds both streams, labelled, however long each is", async () => {
    const reason = await reasonFor({
      stdout: `${"o".repeat(50_000)}STDOUT END`,
      stderr: `${"e".repeat(50_000)}STDERR END`,
    });
    const [, outLabel, out, errLabel, err] = reason.split("\n");
    expect(outLabel).toBe("stdout (cut to the last 4000 characters):");
    expect(out).toHaveLength(4000);
    expect(out).toMatch(/STDOUT END$/);
    expect(errLabel).toBe("stderr (cut to the last 4000 characters):");
    expect(err).toHaveLength(4000);
    expect(err).toMatch(/STDERR END$/);
  });

  it("does not claim a cut at exactly the limit", async () => {
    const reason = await reasonFor({ stdout: "x".repeat(4000) });
    expect(reason).toContain(`\nstdout:\n${"x".repeat(4000)}`);
  });

  it("does not start a cut stream with half a character", async () => {
    const reason = await reasonFor({ stdout: `a😀${"x".repeat(3999)}` });
    expect(reason.split("\n")[2]).toBe("x".repeat(3999));
  });

  it.each<[string, Ending, string]>([
    ["exit code", { code: 2 }, "exited with code 2"],
    ["time limit", { code: "ETIMEDOUT" }, "timed out: it was stopped at the 30s time limit"],
    ["output limit", { code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" }, "was stopped for exceeding the output limit"],
    ["signal", { signal: "SIGKILL" }, "was killed by SIGKILL"],
  ])("names the ending on a fixed first line: %s", async (_name, ending, words) => {
    const reason = await reasonFor({ stdout: "some output", stderr: "a warning" }, ending);
    expect(firstLine(reason)).toBe(`Tests failed: \`npm test\` ${words}.`);
    expect(reason).toContain("some output");
    expect(reason).toContain("a warning");
    expect(reason).not.toContain(WRAPPER);
  });

  it("is only the first line when the command printed nothing", async () => {
    expect(await reasonFor({})).toBe("Tests failed: `npm test` exited with code 1.");
  });

  it("keeps a multi-line command on the first line", async () => {
    expect(await reasonFor({}, { code: 1 }, "npm run lint &&\n  npm test")).toBe(
      "Tests failed: `npm run lint && npm test` exited with code 1.",
    );
  });

  it("redacts a credential before cutting, so no part of it survives", async () => {
    const secret = `sk-ant-api03-${"A".repeat(80)}`;
    // The cut would fall inside the secret.
    const reason = await reasonFor({ stdout: `${secret} ${"x".repeat(3960)}` });
    expect(reason).not.toContain("AAAA");
  });

  it.each([
    [{ stderr: "401 Unauthorized" }, "npm test"],
    [{ stderr: "Error: rate limit exceeded (429)" }, "npm test"],
    // The command itself matches the vendor sign-in pattern.
    [{ stdout: "expected 200" }, "vitest run tests/login"],
  ])("is not a vendor failure to the run verdict: %o, %s", async (output, command) => {
    const run = failedRun(await reasonFor(output, { code: 1 }, command));
    expect(classifyRun({ run, attempt: 1, rexDir: ".rex" }).class).not.toBe("vendor-transient");
  });

  it.each([
    ["Expected: Brief too large for configured context window", "budget-timeout"],
    ["Expected: Refusing to mark this task completed: work is uncommitted", "completion-held"],
    // At the start of a printed line, exactly as hench words them.
    ["Brief too large for configured context window", "budget-timeout"],
    ["⚠ Refusing to mark this task completed: work is uncommitted", "completion-held"],
    ["⚠ Completion kept: x\n  ⚠ Refusing to mark this task completed: work is uncommitted", "completion-held"],
  ])("printed text does not steer the run verdict: %s", async (stdout, wrong) => {
    const run = failedRun(await reasonFor({ stdout }));
    expect(classifyRun({ run, attempt: 1, rexDir: ".rex" }).class).not.toBe(wrong);
  });
});

describe("failed test command name", () => {
  const named = async (command: string): Promise<string> =>
    firstLine(await reasonFor({}, { code: 1 }, command))
      .replace(/^Tests failed: /, "")
      .replace(/ exited with code 1\.$/, "");

  it.each([
    ["sh fixture.sh --auth-token dummy_token_1234", "`sh fixture.sh …`"],
    ['sh fixture.sh --password "test only phrase"', "`sh fixture.sh …`"],
    ["sh fixture.sh -k dummy_token_1234", "`sh fixture.sh …`"],
    ["sh -c 'sh fixture.sh --auth-token dummy_token_1234'", "`sh …`"],
    ["sh fixture.sh user:dummypass77@host", "`sh fixture.sh …`"],
    ["sh fixture.sh me@example.test:dummypass77@host", "`sh fixture.sh …`"],
    ["sh fixture.sh https://user:dummy/pass77@host", "`sh fixture.sh …`"],
  ])("keeps a credential out of the reason and the run file: %s", async (command, name) => {
    const reason = await reasonFor({ stderr: "boom" }, { code: 1 }, command);
    expect(firstLine(reason)).toBe(`Tests failed: ${name} exited with code 1.`);
    for (const text of [reason, await savedError(reason)]) {
      expect(text).toContain("boom");
      expect(text).not.toMatch(/dummy|1234|test only|only|phrase/);
    }
  });

  it.each([
    "npm test",
    "npm run lint && npm test",
    "npm run lint || npm test",
    "npm run lint; npm test | tee out.log",
    "npm run test:unit",
    "npm test @scope/name",
  ])("names plain commands in full: %s", async (command) => {
    expect(await named(command)).toBe(`\`${command}\``);
  });

  it.each([
    "API_TOKEN=$CI_TOKEN npm test",
    'API_TOKEN="two words" npm test',
    "API_TOKEN='two words' npm test",
    String.raw`API_TOKEN=two\ words npm test`,
    "API_TOKEN=${CI_TOKEN} CI=1 npm test",
  ])("leaves leading assignments out: %s", async (command) => {
    expect(await named(command)).toBe("`npm test`");
  });

  it("leaves out an assignment that opens a later command", async () => {
    expect(await named('npm run lint && API_TOKEN="two words" npm test')).toBe("`npm run lint && npm test`");
  });

  it.each([
    ["npm test > out.log", "`npm test …`"],
    ["npm test 2>&1", "`npm test …`"],
    ["npm test & secret", "`npm test …`"],
    ["npm run lint && 'secret' word", "`npm run lint …`"],
    ["make TOKEN=secret word", "`make …`"],
    ['sh pre"se cret" word', "`sh …`"],
    ["npm test -- secret", "`npm test …`"],
  ])("stops for good at the first word that is not plain: %s", async (command, name) => {
    expect(await named(command)).toBe(name);
  });

  it.each([
    "'my runner' secret",
    "$RUNNER secret",
    "(npm test)",
    // Values whose end cannot be told without a shell parser.
    "API_TOKEN=$(printf two words) npm test",
    "API_TOKEN=`printf two words` npm test",
    "API_TOKEN=${X:-one two words} npm test",
    'API_TOKEN="${X:-"one two words"}" npm test',
    String.raw`API_TOKEN=$'a\' two words' npm test`,
  ])("says the configured test command when nothing plain opens it: %s", async (command) => {
    expect(await named(command)).toBe("the configured test command");
  });

  it("still redacts a token with a known shape in a plain word", async () => {
    expect(await named(`sh fixture.sh ${TOKEN}`)).toBe("`sh fixture.sh [redacted:token]`");
  });
});

describe("terminal codes in the output of a failed test command", () => {
  const split = (code: string): string => `${TOKEN.slice(0, 20)}${code}${TOKEN.slice(20)}`;

  it.each([
    ["colour between a password key and its colon", '"password"\x1b[0m: "dummy phrase"', /dummy|phrase/],
    ["colour inside a token", split("\x1b[31m"), /a1a1/],
    ["colon-separated colour inside a token", split("\x1b[38:2::1:2:3m"), /a1a1/],
    ["cursor move inside a token", split("\x1b[1;5H"), /a1a1/],
    ["hyperlink inside a token", split("\x1b]8;;https://example.test/a+b,c!\x1b\\"), /a1a1/],
    ["control characters inside a token", split("\x00\x08"), /a1a1/],
  ])("do not hide a secret: %s", async (_name, secret, leak) => {
    for (const stream of ["stdout", "stderr"]) {
      const reason = await reasonFor({ [stream]: `before\n${secret}\n\tafter` });
      for (const text of [reason, await savedError(reason)]) {
        expect(text).toMatch(/before\n.*\n\tafter/);
        expect(text).not.toMatch(leak);
      }
    }
  });

  it("do not use up the limit", async () => {
    const reason = await reasonFor({ stdout: `START${"\x1b[31mx\x1b[0m".repeat(3000)}` });
    expect(reason).toContain(`\nstdout:\nSTART${"x".repeat(3000)}`);
  });

  const CODES: [string, string][] = [
    ["colour", "\x1b[32m"],
    ["erase", "\x1b[2K"],
    ["cursor move", "\x1b[1;5H"],
    ["link end", "\x1b]8;;\x1b\\"],
    ["bell", "\x07"],
    ["NUL", "\x00"],
  ];
  const BODY = "Qz7".repeat(12);
  const SECRETS: [string, string][] = [
    ["sk- key", `sk-${BODY}`],
    ["Bearer", `Bearer ${BODY}`],
    ["Basic", `Basic ${BODY}`],
    ["-u", `-u user:${BODY}`],
    ["Authorization: Token", `Authorization: Token ${BODY}`],
    ["--token", `--token ${BODY}`],
  ];
  const pairs = (codes: [string, string][]): [string, string, string, string][] =>
    codes.flatMap(([code, chars]) =>
      SECRETS.map(([name, secret]): [string, string, string, string] => [name, code, secret, chars]),
    );

  async function expectMasked(line: string): Promise<void> {
    const reason = await reasonFor({ stdout: `before\n${line}\nafter` });
    for (const text of [reason, await savedError(reason)]) {
      expect(text).toMatch(/before\n[^]*\[redacted:[^]*\nafter/);
      expect(text).not.toMatch(/Qz|z7|7Q/);
    }
  }

  it.each(pairs([["carriage return", "\r"], ...CODES]))(
    "do not join a secret to the text before it: %s after a %s",
    async (_name, _code, secret, chars) => {
      await expectMasked(`Uploading 100${chars}${secret}`);
    },
  );

  // No carriage return here: it ends the line, so it ends the secret too.
  it.each(pairs(CODES))("do not uncover a secret they split: %s by a %s", async (_name, _code, secret, chars) => {
    for (const at of [secret.length - BODY.length + 2, secret.length - 3]) {
      await expectMasked(`${secret.slice(0, at)}${chars}${secret.slice(at)}`);
    }
  });

  it.each(CODES)("do not uncover a password by splitting its key and colon: %s", async (_name, chars) => {
    await expectMasked(`"password"${chars}: "${BODY}"`);
  });

  it("remove no other line when a link code is unfinished", async () => {
    const reason = await reasonFor({
      stdout: "\x1b]8;;https://example.test\nFAIL src/a.test.ts\nexpected 1 to be 2\ndone\x07",
    });
    expect(reason).toContain("\nFAIL src/a.test.ts\nexpected 1 to be 2\ndone");
  });

  // Separates linear from quadratic. Measured at this size: clean under 10 ms;
  // a space for each code instead of each run 6 s; a link payload that may hold
  // another link's opening 28 s.
  const LINEAR_MS = 2_000;
  it.each(["\x1b]", "\x9d"])("take linear time when unfinished: %j", async (code) => {
    const stdout = `password=x${code.repeat(100_000)}y`;
    const started = performance.now();
    await reasonFor({ stdout });
    expect(performance.now() - started).toBeLessThan(LINEAR_MS);
  });

  it("leave line breaks and tabs, a carriage return being a line break", async () => {
    const reason = await reasonFor({ stdout: "10%\r20%\r\nnext\n\n\tend\x1b[0m" });
    expect(reason).toContain("\nstdout:\n10%\n20%\nnext\n\n\tend");
  });

  it("leave no space behind on a line without a secret", async () => {
    expect(await reasonFor({ stdout: "a\x1b[1mb\x1b[0mc" })).toContain("\nstdout:\nabc");
  });

  it.each([
    ["coloured", "BEGIN RSA PRIVATE KEY", "END RSA PRIVATE KEY"],
    ["a code inside a word of its first line", "BEGIN RSA PRI\x1b[1mVATE KEY", "END RSA PRIVATE KEY"],
    ["a code for a space in its first line", "BEGIN RSA\x1b[1CPRIVATE KEY", "END RSA PRIVATE KEY"],
    ["a code inside a word of its last line", "BEGIN RSA PRIVATE KEY", "END RSA PRI\x1b[1mVATE KEY"],
  ])("leave a private key masked as one block, and the lines beside it: %s", async (_name, begin, end) => {
    const key = [`-----${begin}-----`, "Proc-Type: 4,ENCRYPTED", "", BODY, BODY, `-----${end}-----`]
      .map((line) => `\x1b[33m${line}\x1b[0m`)
      .join("\n");
    const joined = `Uploading 100\x1b[0m--token ${BODY}`;
    const reason = await reasonFor({ stdout: `${joined}\n${key}\n${joined}\nafter` });
    const masked = "Uploading 100 --token [redacted:value]";
    expect(reason.split("\nstdout:\n")[1].split("\n").map((line) => line.trim())).toEqual([
      masked,
      "[redacted:private-key]",
      masked,
      "after",
    ]);
    expect(await savedError(reason)).toBe(reason);
  });
});
