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
// Spied on only to count its calls.
vi.mock("../../../src/prd/llm-gateway.js", { spy: true });

import { exec, execStdout } from "../../../src/process/exec.js";
import { execRepoShellCmd } from "../../../src/guard/sandbox.js";
import { classifyRun } from "../../../src/agent/analysis/run-verdict.js";
import { redactSecrets } from "../../../src/prd/llm-gateway.js";
import type { RunRecord } from "../../../src/schema/index.js";
import { saveRun } from "../../../src/store/runs.js";
import {
  formatValidationResult,
  validateCompletion,
  type CompletionValidationResult,
} from "../../../src/validation/completion.js";
import { cleanOutputs } from "../../../src/validation/printed-output.js";

/** Stands in for the sandbox argv that exec's own error message embeds. */
const WRAPPER = "sandbox-exec -p (version 1)(deny default)";

interface Ending {
  code?: string | number;
  signal?: string;
}

async function resultFor(
  output: { stdout?: string; stderr?: string },
  ending: Ending = { code: 1 },
  testCommand = "npm test",
): Promise<CompletionValidationResult> {
  vi.mocked(execRepoShellCmd).mockResolvedValue({
    stdout: output.stdout ?? "",
    stderr: output.stderr ?? "",
    exitCode: typeof ending.code === "number" ? ending.code : null,
    error: Object.assign(new Error(`Command failed: ${WRAPPER} ${testCommand}`), ending),
    launched: true,
  });
  const result = await validateCompletion("/project", { testCommand });
  expect(result).toMatchObject({ valid: false, testsRan: true, testsPassed: false });
  return result;
}

async function reasonFor(...args: Parameters<typeof resultFor>): Promise<string> {
  return (await resultFor(...args)).reason!;
}

const firstLine = (text: string): string => text.split("\n")[0];

const LEFT_OUT = "[line left out: it may hold a credential]";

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
      "Tests failed: exited with code 1. Command: `npm test`.\nstdout:\nFAIL src/a.test.ts\nexpected 1 to be 2",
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
    expect(firstLine(reason)).toBe(`Tests failed: ${words}. Command: \`npm test\`.`);
    expect(reason).toContain("some output");
    expect(reason).toContain("a warning");
    expect(reason).not.toContain(WRAPPER);
  });

  it("is only the first line when the command printed nothing", async () => {
    expect(await reasonFor({})).toBe("Tests failed: exited with code 1. Command: `npm test`.");
  });

  it("keeps a multi-line command on the first line", async () => {
    expect(await reasonFor({}, { code: 1 }, "npm run lint &&\n  npm test")).toBe(
      "Tests failed: exited with code 1. Command: `npm run lint && npm test`.",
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
      .replace(/^Tests failed: exited with code 1\. Command: /, "")
      .replace(/\.$/, "");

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
    expect(firstLine(reason)).toBe(`Tests failed: exited with code 1. Command: ${name}.`);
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
    for (const stream of ["stdout", "stderr"]) {
      const reason = await reasonFor({ [stream]: `START${"\x1b[31mx\x1b[0m".repeat(3000)}` });
      expect(reason).toContain(`\n${stream}:\nSTART${"x".repeat(3000)}`);
    }
  });

  const CODES: [string, string][] = [
    ["colour", "\x1b[32m"],
    ["erase", "\x1b[2K"],
    ["cursor move", "\x1b[1;5H"],
    ["link end", "\x1b]8;;\x1b\\"],
    ["bell", "\x07"],
    ["NUL", "\x00"],
    ["column move", "\x1b[10G"],
    ["move right", "\x1b[3C"],
    ["vertical tab", "\x0b"],
    ["form feed", "\x0c"],
    ["device string", "\x1bPq#0;2\x1b[0m\x1b\\"],
    ["8-bit device string", "\x90q#0;2\x9c"],
    ["code printed as \\u001b", "\\u001b[33m"],
    ["code printed as \\x1b", "\\x1b[1;5H"],
    ["code printed as \\033", "\\033[0m"],
    ["code printed as \\e", "\\e[2K"],
    ["code printed as \\\\u001b", "\\\\u001b[33m"],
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
      expect(text).toMatch(/before\n[^]*(?:\[redacted:|\[line left out)[^]*\nafter/);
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
  // looking for the end of a device string from every opening 6 s; a link
  // payload that may hold another link's opening 10 s.
  const LINEAR_MS = 2_000;
  it.each(["\x1b]", "\x9d", "\x1bP", "\x90"])("take linear time when unfinished: %j", async (code) => {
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
    expect(reason.split("\nstdout:\n")[1].split("\n").map((line) => line.trim())).toEqual([
      LEFT_OUT,
      "[redacted:private-key]",
      LEFT_OUT,
      "after",
    ]);
    expect(await savedError(reason)).toBe(reason);
  });

  const joinedAndSplit = [...SECRETS, ["quoted password", `"password": "${BODY}"`] as [string, string]].flatMap(
    ([name, secret]) => CODES.map(([code, chars]): [string, string, string, string] => [name, code, secret, chars]),
  );
  it.each(joinedAndSplit)(
    "do not uncover a secret that is both joined to text and split: %s, %s",
    async (_name, _code, secret, chars) => {
      const body = secret.indexOf(BODY);
      for (const join of [chars, "\r", `${chars}\x1b[1G`]) {
        // Coloured, then split early, in the middle and near the end.
        for (const at of [body, body + 2, body + 18, body + BODY.length - 2]) {
          await expectMasked(`Uploading 100${join}${secret.slice(0, at)}${chars}${secret.slice(at)}${chars}`);
        }
      }
    },
  );

  it("do not uncover either of two secrets on a line, one joined and one split", async () => {
    const splitToken = `--token ${BODY.slice(0, 9)}\x1b[1m${BODY.slice(9)}`;
    await expectMasked(`Uploading 100\x1b[0msk-${BODY} ${splitToken}`);
    await expectMasked(`${splitToken} 100\x1b[0msk-${BODY}`);
  });

  it("do not hide a secret when a cursor move stands for the space before it", async () => {
    await expectMasked(`--token\x1b[1C${BODY}`);
  });

  /** The shapes of an AWS key id and secret, and neither. */
  const AWS_ID = `AKIA${"Q7".repeat(8)}`;
  const AWS_SECRET = "Qz7/".repeat(10);

  it.each([
    ["key id on stdout", { stdout: `id ${AWS_ID}`, stderr: `got ${AWS_SECRET}` }],
    ["key id on stderr", { stdout: `got ${AWS_SECRET}`, stderr: `id ${AWS_ID}` }],
    ["joined to text", { stdout: `id ${AWS_ID}\nUploading100\x1b[0m${AWS_SECRET}` }],
  ])("do not hide an AWS secret: %s", async (_name, output) => {
    const reason = await reasonFor(output);
    for (const text of [reason, await savedError(reason)]) {
      expect(text).toMatch(/\[redacted:token\]|\[line left out/);
      expect(text).not.toContain("Qz7/");
    }
  });

  it("leave a line without a secret as its text", async () => {
    const reason = await reasonFor({
      stdout: "\x1b[31mFAIL\x1b[0m src/\x1b[1ma.test.ts\x1b[22m:\x1b[33m12\x1b[39m (missing \x1b[36m--token\x1b[39m)",
    });
    expect(reason).toContain("\nstdout:\nFAIL src/a.test.ts:12 (missing --token)");
  });

  it("do not let a stream's last line turn the other's first into a value", async () => {
    const reason = await reasonFor({ stdout: "password:", stderr: "Something else" });
    expect(reason).toContain("\nstdout:\npassword:\nstderr:\nSomething else");
  });

  it.each(["", "\x1b[33m"])("keep both sections when a private key runs from one into the other: %j", async (code) => {
    const reason = await reasonFor({
      stdout: `out\n${code}-----BEGIN PRIVATE KEY-----\n${code}${BODY}\n`,
      stderr: `${code}${BODY}\n${code}-----END PRIVATE KEY-----\nerr`,
    });
    expect(reason).toBe(
      "Tests failed: exited with code 1. Command: `npm test`." +
        "\nstdout:\nout\n[redacted:private-key]\nstderr:\n[redacted:private-key]\nerr",
    );
  });

  it.each([20, 32, 36, 40, 64])("do not hide a secret with a body of %i characters", async (length) => {
    const body = "Qz7".repeat(22).slice(0, length);
    const secrets = [
      // The shortest the redactor knows as a key of this kind.
      length < 32 ? `sk-proj-${body}` : `sk-${body}`,
      `Bearer ${body}`,
      `Basic ${body}`,
      `-u user:${body}`,
      `Authorization: Token ${body}`,
      `--token ${body}`,
      `"password": "${body}"`,
      `https://user:${body}@host.test/`,
    ];
    for (const secret of secrets) {
      const from = secret.indexOf(body);
      const splits = [1, Math.floor(length / 2), length - 1, ...(length > 40 ? [length - 40] : [])];
      const bodies = [secret, ...splits.map((at) => `${secret.slice(0, from + at)}\x1b[1m${secret.slice(from + at)}`)];
      const lines = bodies.flatMap((text) => [
        `step_1\x1b[33m${text}`,
        `${text}\x1b[2K\x1b[1GDone`,
        `step_1\x1b[33m${text}\x1b[2K\x1b[1GDone`,
      ]);
      const result = await resultFor({ stdout: `before\n${lines.join("\nbeside\n")}\nafter` });
      const shown = `before\n${lines.map(() => LEFT_OUT).join("\nbeside\n")}\nafter`;
      expect(result.reason).toContain(`\nstdout:\n${shown}`);
      for (const text of [result.reason!, formatValidationResult(result), await savedError(result.reason!)]) {
        expect(text).not.toMatch(/Qz|z7|7Q/);
      }
    }
  });

  it.each([200, 400, 1_500])("do not hide a URL password of %i characters joined to text and split once", (length) => {
    const body = "Qz7".repeat(length).slice(0, length);
    for (const at of [1, Math.floor(length / 3), Math.floor((2 * length) / 3), length - 1]) {
      const line = `step_1\x1b[33mhttps://user:${body.slice(0, at)}\x1b[1m${body.slice(at)}@host.test/`;
      expect(cleanOutputs([`before\n${line}\nafter`])[0].text, `split at ${at}`).toBe(`before\n${LEFT_OUT}\nafter`);
    }
  });

  it.each([
    ["before it", `step_1\x1b[33m${AWS_SECRET}`],
    ["after it", `${AWS_SECRET}\x1b[2K\x1b[1GDone`],
    ["on both sides", `step_1\x1b[33m${AWS_SECRET}\x1b[2K\x1b[1GDone`],
    ["on both sides, and split", `1\x1b[33m${AWS_SECRET.slice(0, 9)}\x1b[m${AWS_SECRET.slice(9)}\x1b[1GDone`],
  ])("do not hide an AWS secret joined to text %s", async (_name, line) => {
    for (const output of [{ stdout: `${line}\nafter`, stderr: AWS_ID }, { stdout: AWS_ID, stderr: `${line}\nafter` }]) {
      const reason = await reasonFor(output);
      expect(reason).toContain(`${LEFT_OUT}\nafter`);
      expect(await savedError(reason)).not.toContain("Qz7/");
    }
  });

  it("do not make a 40-character hash a secret when no AWS key is named", async () => {
    const hash = "aB3d".repeat(10);
    expect(await reasonFor({ stdout: `commit:\x1b[33m${hash}\x1b[0m.` })).toContain(`\nstdout:\ncommit:${hash}.`);
  });

  it("leave ordinary output as its text", async () => {
    const lines: [string, string][] = [
      ["\x1b[32m✓\x1b[39msrc/a.test.ts\x1b[2m(\x1b[22m3 tests\x1b[2m)\x1b[22m", "✓src/a.test.ts(3 tests)"],
      ["at \x1b[36msrc/auth/token.ts\x1b[39m:\x1b[33m12\x1b[39m:\x1b[33m5\x1b[39m", "at src/auth/token.ts:12:5"],
      ["\x1b[31m-\x1b[39mexpected\x1b[1m:\x1b[22m1", "-expected:1"],
      // Codes printed as text stay when they hide nothing.
      ['Received: "\\u001b[31mred\\u001b[39m"', 'Received: "\\u001b[31mred\\u001b[39m"'],
    ];
    const reason = await reasonFor({ stdout: lines.map(([printed]) => printed).join("\n") });
    expect(reason.split("\nstdout:\n")[1]).toBe(lines.map(([, text]) => text).join("\n"));
  });

  describe("random lines", () => {
    /** The same numbers in [0, 1) every run. */
    function seeded(seed: number): () => number {
      let state = seed;
      return () => {
        state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
        return state / 2 ** 32;
      };
    }
    const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

    it("show no part of a secret", () => {
      const random = seeded(47);
      const upTo = (max: number): number => Math.floor(random() * max);
      const pick = <T>(items: readonly T[]): T => items[upTo(items.length)];
      const chars = (length: number, from = LETTERS): string => Array.from({ length }, () => pick([...from])).join("");
      const code = (): string => pick(CODES)[1];

      /** What opens the secret, its body, and what closes it. */
      const kinds: (() => [string, string, string])[] = [
        () => ["sk-", chars(32 + upTo(33)), ""],
        () => ["Bearer ", `${chars(19 + upTo(45))}7`, ""],
        () => ["Basic ", `${chars(19 + upTo(45))}7`, ""],
        () => ["-u user:", `${chars(19 + upTo(45))}a`, ""],
        () => ["Authorization: Token ", chars(20 + upTo(45)), ""],
        () => ["--token ", chars(20 + upTo(45)), ""],
        () => ['"password": "', chars(20 + upTo(45)), '"'],
        () => ["https://user:", chars(20 + upTo(45)), "@host.test/"],
        () => ["SK", chars(32, "0123456789abcdef"), ""],
        () => ["", `${chars(37)}aB3`, ""], // AWS: the other stream names a key id.
      ];

      for (let n = 0; n < 4_000; n++) {
        const [open, body, close] = pick(kinds)();
        const splits = Array.from({ length: upTo(3) }, () => 1 + upTo(body.length - 1)).sort((a, b) => a - b);
        const split = [0, ...splits].map((from, i) => body.slice(from, splits[i])).join("|");
        const opening = random() < 0.2 ? open.replace(/ $/, "\x1b[1C") : open;
        // At least one code stands between two characters.
        const before = splits.length === 0 || random() < 0.6 ? `${pick(["step_1", "Uploading 100", "x"])}${code()}` : "";
        const after = random() < 0.5 ? `${code()}${pick(["Done", "_2", "100%"])}` : "";
        const line = `${before}${opening}${split.replaceAll("|", code)}${close}${after}`;

        const [{ text }] = cleanOutputs([line, AWS_ID]);
        expect(text, JSON.stringify(line)).toBe(LEFT_OUT);
      }

      // Longer than the text taken around one or two spaces.
      for (let n = 0; n < 50; n++) {
        const password = chars(500 + upTo(1_000));
        const early = 1 + upTo(100);
        for (const body of [password, `${password.slice(0, early)}${code()}${password.slice(early)}`]) {
          const line = `step_1${code()}https://user:${body}@host.test/`;
          expect(cleanOutputs([line])[0].text, JSON.stringify(line)).toBe(LEFT_OUT);
        }
      }
    });
  });

  // Counted in characters redacted, not timed.
  describe("when checking them takes too much work", () => {
    const LIMIT = 10_000_000;
    const SIZE = 900_000;
    /** Coded pieces that all differ and hold no secret, `perLine` to a line. */
    const dense = (size: number, perLine: number, word = "word"): string => {
      let text = "";
      for (let i = 1; text.length < size; i++) text += `${i}\x1b[1m${word}${i}\x1b[0m${i % perLine ? "" : "\n"}`;
      return text;
    };

    it.each([["on many lines", 20], ["on one line", Infinity]])("stays within the limit %s", async (_name, perLine) => {
      const output = { stdout: dense(SIZE, perLine), stderr: dense(SIZE, perLine, "test") };
      vi.mocked(redactSecrets).mockClear();
      const reason = await reasonFor(output);
      const redacted = vi.mocked(redactSecrets).mock.calls.reduce((sum, [text]) => sum + text.length, 0);
      // Beside the checks: both outputs once, and the command.
      expect(redacted).toBeLessThanOrEqual(LIMIT + 2 * SIZE + 100);
      expect(redacted).toBeGreaterThan(LIMIT / 2);
      expect(reason).toMatch(/\nstdout \(cut to the last \d+ characters\):[^]*\nstderr \(cut to the last \d+ characters\):/);
    });

    it("shows nothing up to the line it ran out in, and says so", async () => {
      const reason = await reasonFor({ stdout: `early\n${dense(SIZE, Infinity)}\nlast` });
      expect(reason).toMatch(/\nstdout \(cut to the last 4 characters\):\nlast$/);
      expect(await reasonFor({ stdout: dense(SIZE, Infinity) })).toMatch(/\nstdout \(cut to the last 0 characters\):$/);
    });

    it("gives stderr no less than stdout", () => {
      const output = dense(SIZE, 20);
      const [stdout, stderr] = cleanOutputs([output, dense(SIZE, 20, "test")]);
      expect(stderr.cut).toBe(true);
      expect(stderr.text.length).toBeGreaterThan(4_000);
      expect(stderr.text.length).toBeGreaterThanOrEqual(stdout.text.length);
      // What one does not need, the other gets.
      expect(cleanOutputs([output, "short"])[0].text.length).toBeGreaterThan(stdout.text.length * 1.5);
      expect(cleanOutputs(["short", output])[1].text.length).toBeGreaterThan(stdout.text.length * 1.5);
    });

    it("still masks an AWS secret whose key id is in the text left out", async () => {
      const reason = await reasonFor({ stdout: `id ${AWS_ID}\n${dense(SIZE, Infinity)}\ngot ${AWS_SECRET}` });
      expect(reason).toMatch(/characters\):\ngot \[redacted:token\]$/);
    });
  });
});

describe("a private key in the output of a failed test command", () => {
  const BEGIN = "-----BEGIN RSA PRIVATE KEY-----";
  const END = "-----END RSA PRIVATE KEY-----";
  const BODY = ["Qz7+".repeat(16), "Qz7/".repeat(16), "Qz7="];
  const HEADERS = ["Proc-Type: 4,ENCRYPTED", "DEK-Info: AES-256-CBC,Qz7Qz7", ""];
  const MASK = "[redacted:private-key]";

  it.each<[string, { stdout: string[]; stderr?: string[] }, string]>([
    ["no last line", { stdout: ["a b", BEGIN, ...BODY, "c d"] }, `stdout:\na b\n${MASK}\nc d`],
    ["no last line, with headers", { stdout: ["a b", BEGIN, ...HEADERS, ...BODY] }, `stdout:\na b\n${MASK}`],
    ["no last line, then other output", { stdout: [BEGIN, "Error: no key"] }, `stdout:\n${MASK}\nError: no key`],
    ["no first line", { stdout: ["a b", ...BODY, END, "c d"] }, `stdout:\na b\n${MASK}\nc d`],
    ["no first line, with headers", { stdout: ["a b", ...HEADERS, ...BODY, END] }, `stdout:\na b\n${MASK}`],
    ["two, the first cut short", { stdout: [BEGIN, BODY[0], "a b", BEGIN, ...BODY, END, "c d"] }, `stdout:\n${MASK}\na b\n${MASK}\nc d`],
    [
      "running from stdout into stderr",
      { stdout: ["a b", BEGIN, BODY[0]], stderr: ["Warning: c d", BODY[1], BODY[2], END, "e f"] },
      `stdout:\na b\n${MASK}\nstderr:\nWarning: c d\n${MASK}\ne f`,
    ],
  ])("shows none of its text, and every other line: %s", async (_name, { stdout, stderr = [] }, shown) => {
    for (const [on, off] of [["", ""], ["\x1b[33m", "\x1b[0m"], ["\\u001b[33m", "\\u001b[39m"]]) {
      // Only the key is coloured, as other lines keep codes printed as text.
      const print = (lines: string[]): string =>
        lines.map((line) => (/^[a-e] [b-f]$|: [a-z]/.test(line) ? line : `${on}${line}${off}`)).join("\n");
      const reason = await reasonFor({ stdout: print(stdout), stderr: print(stderr) });
      expect(reason).toBe(`Tests failed: exited with code 1. Command: \`npm test\`.\n${shown}`);
      expect(await savedError(reason)).toBe(reason);
    }
  });

  it.each<[string, (line: string, i: number) => string]>([
    ["pytest's diff", (line) => `E   + ${line}`],
    ["a diff", (line) => `- ${line}`],
    ["padded line numbers", (line, i) => `${String(i + 8).padStart(4)} | ${line}`],
    ["line numbers", (line, i) => `${i + 8} | ${line}`],
    ["line numbers without spaces", (line, i) => `${i + 8}|${line}`],
    ["a code frame", (line, i) => `${i === 0 ? ">" : " "} ${i + 10} | ${line}`],
    ["a stream name", (line) => `[stdout] ${line}`],
    ["a quote", (line) => `"${line}`],
    ["quotes", (line) => `'${line}\\n',`],
    ["spaces lost at the end", (line) => `E   + ${line}`.trimEnd()],
  ])("shows none of its text when it is cut short and its lines have a prefix: %s", async (_name, print) => {
    for (const key of [[BEGIN, ...BODY], [BEGIN, ...HEADERS, ...BODY], [...BODY, END], [...HEADERS, ...BODY, END]]) {
      for (const beside of ["Error: no key", print("c d", 20)]) {
        const reason = await reasonFor({ stdout: ["a b", ...key.map(print), beside].join("\n") });
        expect(reason.split("\nstdout:\n")[1]).toBe(`a b\n${MASK}\n${beside}`);
        expect(await savedError(reason)).toBe(reason);
      }
    }
  });

  it("shows none of its long lines when their prefix is not like that of the first", async () => {
    const reason = await reasonFor({ stdout: `E   Failed: ${BEGIN}\nE     ${BODY[0]}\nE     at a b` });
    expect(reason).toContain(`\nstdout:\n${MASK}\nE     at a b`);
  });

  it("leaves a line beside it that is as short as the prefix", async () => {
    const reason = await reasonFor({ stdout: `E   + ${BEGIN}\nE   + ${BODY[0]}\nafter:\nDone: x` });
    expect(reason).toContain(`\nstdout:\n${MASK}\nafter:\nDone: x`);
  });
});

describe("the command repeated in the output of a failed test command", () => {
  const COMMAND = "npm test -- --auth-token dummy_token_1234";

  const shownOf = async (stdout: string, command = COMMAND): Promise<string> => {
    const result = await resultFor({ stdout, stderr: "a warning" }, { code: 1 }, command);
    for (const text of [result.reason!, formatValidationResult(result), await savedError(result.reason!)]) {
      expect(text).not.toMatch(/dummy|1234/);
      expect(text).toContain("\nstderr:\na warning");
    }
    return result.reason!.split("\nstdout:\n")[1].split("\nstderr:\n")[0];
  };

  it.each([
    ["npm", "> app@1.0.0 test\n> node fixture.js --auth-token dummy_token_1234\n", "> app@1.0.0 test\n> node fixture.js …"],
    [
      "npm, coloured",
      "\x1b[2m>\x1b[0m app@1.0.0 test\n\x1b[2m> node fixture.js --auth-token\x1b[1C\x1b[1mdummy_token_1234\x1b[0m",
      "> app@1.0.0 test\n> node fixture.js …",
    ],
    ["yarn", "$ node fixture.js --auth-token dummy_token_1234", "$ node fixture.js …"],
    ["a command that nothing plain opens", "$ 'my runner' dummy_token_1234", "$ …"],
    ["set -x", "+ node fixture.js --auth-token dummy_token_1234", "+ node fixture.js …"],
    ["a flag with its value attached", "ran --auth-token=dummy_token_1234", "ran …"],
    ["a list of arguments", '["--auth-token","dummy_token_1234"]', '[" …'],
    ["codes for the spaces around the flag", "ran x\x1b[1C--auth-token\x1b[1Cdummy_token_1234", "ran x …"],
  ])("does not show what its name leaves out: %s", async (_name, stdout, shown) => {
    expect(await shownOf(stdout)).toBe(shown);
  });

  it("does not show the value a short flag holds", async () => {
    expect(await shownOf("bad option -pdummy1234", "npm test -- -pdummy1234")).toBe("bad option …");
  });

  it.each([
    "> 11 | const a = 1;\n> 12 | expect(x)\n     | ^",
    "missing --auth-token",
    "see --auth-token-file and x--auth-token y",
    "> a quote of one line, with \"text\"",
  ])("leaves other lines whole: %j", async (stdout) => {
    expect(await shownOf(stdout)).toBe(stdout);
  });

  it.each(["dummysecret99", '"dummysecret99"', "'dummysecret99'"])("does not show an echoed value: %s", async (value) => {
    const command = `npm test -- ${value}`;
    for (const printed of ["dummysecret99", '"dummysecret99"', "x dummysecret99 && y"]) {
      const shown = printed.startsWith("x") ? "node fixture.js x …" : "node fixture.js …";
      for (const banner of ["> app@1.0.0 test", "> @scope/app@1.0.0 test /some where/app", "> test"]) {
        expect(await shownOf(`${banner}\n> node fixture.js ${printed}`, command)).toBe(`${banner}\n> ${shown}`);
      }
      // yarn and bun
      expect(await shownOf(`$ node fixture.js ${printed}`, command)).toBe(`$ ${shown}`);
    }
  });

  it.each([
    ["a word", "npm test -- hunter", "$ node fixture.js hunter", "$ node fixture.js …"],
    ["after a code for a space", "npm test -- hunter", "$ node fixture.js\x1b[1Chunter", "$ node fixture.js …"],
    ["a part of another word", "npm test -- fix", "$ node fixture.js prefix", "$ node fixture.js prefix"],
  ])("cuts an echoed command at a value, whatever it looks like: %s", async (_name, command, stdout, shown) => {
    expect(await shownOf(stdout, command)).toBe(shown);
  });

  it.each([
    [
      "npm test -- --auth-key 'dummy_token_1234'",
      "[\n  '--auth-key',\n  'dummy_token_1234'\n]",
      "[\n  ' …\n  ' …\n]",
    ],
    ["npm test -- dummysecret99", "Unknown argument: dummysecret99", "Unknown argument: …"],
    ["npm test -- --key=dummysecret99", "Unknown argument: dummysecret99", "Unknown argument: …"],
    ["npm test -- -pdummysecret99", "Unknown argument: dummysecret99", "Unknown argument: …"],
    ["make KEY=dummysecret99", "got dummysecret99", "got …"],
    ["npm test -- dummysecret99==", "got dummysecret99==", "got …"],
    [String.raw`npm test -- dummy\$secret99`, "got dummy$secret99", "got …"],
    ["API_KEY=dummysecret99 npm test", "got dummysecret99", "got …"],
    ["sh -c 'node x.js dummysecret99'", "got dummysecret99", "got …"],
    ['npm test -- -H "X-Key: dummysecret99"', "got 'X-Key: dummysecret99'", "got 'X-Key: …"],
  ])("does not show a value that looks like a secret, in %s", async (command, stdout, shown) => {
    expect(await shownOf(stdout, command)).toBe(shown);
  });

  it.each([
    ["with the value after it", "npm test -- -p hunter", "ran x -p hunter", "ran x …"],
    ["with the value attached", "npm test -- -phunter", "ran x -phunter", "ran x …"],
    ["of a nested command", "sh -c 'x -p hunter'", "+ y -p hunter", "+ y …"],
    ["that the shell fills in", "npm test -- -p $DUMMY", "ran x -p hunter", "ran x …"],
    ["that the shell fills in, quoted", 'npm test -- -p "a$DUMMY"', "ran x -p hunter", "ran x …"],
    ["that the shell fills in, attached", "npm test -- -p$DUMMY", "ran x -phunter", "ran x …"],
  ])("cuts at a short flag %s", async (_name, command, stdout, shown) => {
    expect(await shownOf(stdout, command)).toBe(shown);
  });

  it.each([
    ['npx vitest run -t "adds numbers"', "✓ src/a.test.ts > adds numbers\nFAIL > accepts -t as a short flag"],
    ['npx vitest run -t "adds 2 numbers"', "✓ src/a.test.ts > adds 2 numbers"],
    ["npx vitest run -t login", "FAIL src/login.test.ts > accepts -t as a short flag\nmissing -t"],
    ["npx vitest run --root . tests/unit/login2fa.test.ts", "FAIL tests/unit/login2fa.test.ts:12"],
    ["npx vitest run --reporter verbose", "a verbose line"],
    ["CI=1 npm test -- x", "$ node fixture.js 1"],
    ["npm test -- -t '$DUMMY'", "accepts -t x"],
    [COMMAND, '1,2c1,2\n> first line\n> expected(5) but got(6)\n> and "more"\n---'],
  ])("leaves lines whole that repeat no secret of %s", async (command, stdout) => {
    expect(await shownOf(stdout, command)).toBe(stdout);
  });

  it("leaves a line whole when the command has no hidden flag", async () => {
    expect(await reasonFor({ stdout: "run with --auth-token x" })).toContain("\nstdout:\nrun with --auth-token x");
  });
});

describe("the saved first line of a failed test command", () => {
  it.each<[Ending, string]>([
    [{ code: 3 }, "exited with code 3"],
    [{ code: "ETIMEDOUT" }, "timed out: it was stopped at the 30s time limit"],
  ])("keeps the ending when the command's name reads like a credential: %o", async (ending, words) => {
    for (const command of ["npm run auth:test", "npm run auth:test-everything"]) {
      const saved = await savedError(await reasonFor({ stderr: "boom" }, ending, command));
      expect(firstLine(saved)).toContain(`Tests failed: ${words}. Command: \`npm run auth:`);
      expect(saved).toContain("boom");
      expect(classifyRun({ run: failedRun(saved), attempt: 1, rexDir: ".rex" }).class).toBe("unclassified");
    }
  });
});

describe("formatted result of a failed test command", () => {
  const long = (name: string): string => `${name} start\n${`${name} line\n`.repeat(600)}${name} end`;

  it("keeps the headline and the end of each stream within the log's limit", async () => {
    const summary = Array.from({ length: 200 }, (_, i) => ` src/file-${i}.ts | 2 +-`).join("\n");
    vi.mocked(exec).mockResolvedValue({ stdout: summary, stderr: "", exitCode: 0, error: null, launched: true });
    const result = await resultFor({ stdout: long("out"), stderr: long("err") });
    const text = formatValidationResult(result);

    expect(text.length).toBeLessThanOrEqual(1600);
    expect(text.length).toBeGreaterThan(1500);
    expect(text).toContain("Changes detected: src/file-0.ts");
    expect(text).toContain("\nTests failed: exited with code 1. Command: `npm test`.\nstdout (cut to the last ");
    expect(text).toMatch(/\nout end\nstderr \(cut to the last \d+ characters\):\n[^]*\nerr end$/);
    // The reason, which becomes run.error, keeps each stream up to its own limit.
    expect(result.reason!.length).toBeGreaterThan(8000);
  });

  it("gives one stream the room the other leaves", async () => {
    const text = formatValidationResult(await resultFor({ stdout: long("out"), stderr: "short" }));
    expect(text.length).toBeLessThanOrEqual(1600);
    expect(text.length).toBeGreaterThan(1500);
    expect(text).toMatch(/\nout end\nstderr:\nshort$/);
  });

  it("stays within the limit when the command is long", async () => {
    const command = `npm test ${"word ".repeat(1000)}`.trim();
    const text = formatValidationResult(await resultFor({ stdout: long("out") }, { code: 1 }, command));
    expect(text.length).toBeLessThanOrEqual(1600);
    expect(text).toContain("\nTests failed: exited with code 1. Command: `npm test word");
    expect(text).toMatch(/\nout end$/);
  });

  it("holds a short reason whole, and says that tests failed once", async () => {
    const result = await resultFor({ stdout: "boom" });
    const text = formatValidationResult(result);
    expect(text.endsWith(`\n${result.reason}`)).toBe(true);
    expect(text.match(/Tests failed:/g)).toHaveLength(1);
  });
});
