import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { cp, mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readPRD } from "../helpers/rex-dir-test-support.js";
import { hermeticEnv } from "../../../../tests/hermetic-harness.mjs";

const cliPath = join(
  fileURLToPath(import.meta.url),
  "..",
  "..",
  "..",
  "dist",
  "cli",
  "index.js",
);

const CLI_E2E_TIMEOUT = 30000;

function run(args: string[]): string {
  return execFileSync("node", [cliPath, ...args], {
    env: hermeticEnv(),
    encoding: "utf-8",
    timeout: 15000,
  });
}

function runExpectFail(args: string[], timeout = 15000): { stdout: string; stderr: string } {
  try {
    const stdout = execFileSync("node", [cliPath, ...args], {
      env: hermeticEnv(),
      encoding: "utf-8",
      timeout,
    });
    return { stdout, stderr: "" };
  } catch (err) {
    return {
      stdout: (err as { stdout?: string }).stdout ?? "",
      stderr: (err as { stderr?: string }).stderr ?? "",
    };
  }
}

/**
 * Point the project's claude CLI at the node binary itself.
 *
 * These tests verify smart-mode *routing*, not LLM output, so the "claude"
 * spawn must fail fast rather than launch a real session: node rejects the
 * provider's `--output-format` flag immediately, which surfaces as the
 * accepted "LLM analysis failed" branch. Without this stub, a machine with a
 * real claude CLI installed launches a genuine LLM call per test; runQuick's
 * SIGTERM only kills the rex process, so on Windows the claude grandchild
 * survived — holding tmpDir handle-locked past cleanup (EBUSY) and leaking an
 * orphan process per test.
 *
 * The stub goes in `.n-dx.local.json`: a `cli_path` in the shared
 * `.n-dx.json` is a repository choosing which binary runs, which the tracked
 * config clamp drops, so the stub there would be ignored and the real CLI run.
 */
async function stubLLM(dir: string): Promise<void> {
  await writeFile(
    join(dir, ".n-dx.local.json"),
    JSON.stringify({ claude: { cli_path: process.execPath } }),
  );
}

/**
 * An initialized project, built by a single `rex init` for the whole file.
 *
 * Every test here used to spawn its own `rex init` — 29 CLI starts costing
 * about a second each locally and three on the Windows CI runner. The spawn
 * produces the same directory every time, so it runs once into a template and
 * each test that needs an initialized project copies it instead.
 *
 * The copy carries the template's basename: `rex init` writes it into
 * `.rex/config.json` as `project` and into the prd_tree heading. Nothing here
 * asserts on either, so a copy behaves as a fresh init would — a test that did
 * assert on the project name would need its own init.
 *
 * Tests that exercise the *missing* `.rex/` path simply do not call
 * {@link useTemplate} and keep the bare directory `beforeEach` gives them.
 */
let templateDir: string;

beforeAll(async () => {
  templateDir = await mkdtemp(join(tmpdir(), "rex-e2e-smart-add-template-"));
  await stubLLM(templateDir);
  run(["init", templateDir]);
});

afterAll(async () => {
  await rm(templateDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** Lay the initialized template over `dir`, replacing a `rex init` spawn. */
async function useTemplate(dir: string): Promise<void> {
  await cp(templateDir, dir, { recursive: true });
}

/**
 * Run command with a very short timeout — used for tests that trigger LLM calls
 * where we just want to verify routing, not wait for the LLM response.
 */
function runQuick(args: string[]): { stdout: string; stderr: string; timedOut: boolean } {
  const result = spawnSync("node", [cliPath, ...args], {
    env: hermeticEnv(),
    encoding: "utf-8",
    timeout: 3000,
  });
  return {
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    timedOut: result.status === null && result.signal === "SIGTERM",
  };
}

describe("rex add (smart mode routing)", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "rex-e2e-smart-add-"));
    await stubLLM(tmpDir);
  });

  afterEach(async () => {
    // maxRetries/retryDelay: the CLI children run with cwd inside tmpDir, so on
    // Windows the directory can still be handle-locked when cleanup runs and a
    // bare rm fails with EBUSY (same pattern as cli-ci-child-cleanup.test.js).
    await rm(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("manual mode still works: rex add epic --title=X", async () => {
    await useTemplate(tmpDir);

    const output = run(["add", "epic", "--title=Test Epic", tmpDir]);

    expect(output).toContain("Created epic: Test Epic");
    expect(output).toContain("ID:");

    // Verify in prd.json
    const prd = readPRD(tmpDir);
    expect(prd.items.some((i: { title: string }) => i.title === "Test Epic")).toBe(true);
  });

  it("manual mode still works: rex add feature with parent", async () => {
    await useTemplate(tmpDir);
    const epicOutput = run(["add", "epic", "--title=My Epic", "--format=json", tmpDir]);
    const epicId = JSON.parse(epicOutput).id;

    const output = run(["add", "feature", `--title=My Feature`, `--parent=${epicId}`, tmpDir]);

    expect(output).toContain("Created feature: My Feature");
  });

  it("--level flag routes to manual mode", async () => {
    await useTemplate(tmpDir);

    const output = run(["add", "--level=epic", "--title=Flag Epic", tmpDir]);

    expect(output).toContain("Created epic: Flag Epic");
    expect(output).toContain("ID:");

    const prd = readPRD(tmpDir);
    expect(prd.items.some((i: { title: string }) => i.title === "Flag Epic")).toBe(true);
  });

  it("--level flag with --parent creates correct child", async () => {
    await useTemplate(tmpDir);
    const epicOutput = run(["add", "--level=epic", "--title=Parent Epic", "--format=json", tmpDir]);
    const epicId = JSON.parse(epicOutput).id;

    const output = run([
      "add",
      `--level=feature`,
      `--title=Child Feature`,
      `--parent=${epicId}`,
      tmpDir,
    ]);

    expect(output).toContain("Created feature: Child Feature");
  });

  it("--title only (no level) defaults to epic", async () => {
    await useTemplate(tmpDir);

    const output = run(["add", "--title=Auto Epic", "--format=json", tmpDir]);
    const parsed = JSON.parse(output);

    expect(parsed.level).toBe("epic");
    expect(parsed.title).toBe("Auto Epic");
  });

  it("--title with --parent infers level from parent", async () => {
    await useTemplate(tmpDir);
    const epicOutput = run(["add", "epic", "--title=E", "--format=json", tmpDir]);
    const epicId = JSON.parse(epicOutput).id;

    const output = run([
      "add",
      `--title=Inferred Feature`,
      `--parent=${epicId}`,
      "--format=json",
      tmpDir,
    ]);
    const parsed = JSON.parse(output);

    expect(parsed.level).toBe("feature");
    expect(parsed.title).toBe("Inferred Feature");
  });

  it("--title bypasses LLM even with description-like text", async () => {
    await useTemplate(tmpDir);

    // With --title, this should NOT trigger smart mode even though the title
    // looks like a natural language description
    const output = run([
      "add",
      "--title=Add user authentication with OAuth support",
      tmpDir,
    ]);

    expect(output).toContain("Created epic: Add user authentication with OAuth support");
    // Should NOT show any LLM-related output
    expect(output).not.toContain("Analyzing");
    expect(output).not.toContain("LLM");
  });

  it("smart mode with --parent validates parent exists", async () => {
    await useTemplate(tmpDir);

    const { stderr } = runExpectFail([
      "add",
      "Add some tasks",
      "--parent=nonexistent-id",
      tmpDir,
    ]);

    expect(stderr).toContain("not found");
  });

  it("smart mode with --parent rejects subtask parent", async () => {
    await useTemplate(tmpDir);

    // Build a chain: epic → feature → task → subtask
    const epicOut = run(["add", "epic", "--title=E", "--format=json", tmpDir]);
    const epicId = JSON.parse(epicOut).id;
    const featOut = run(["add", "feature", "--title=F", `--parent=${epicId}`, "--format=json", tmpDir]);
    const featId = JSON.parse(featOut).id;
    const taskOut = run(["add", "task", "--title=T", `--parent=${featId}`, "--format=json", tmpDir]);
    const taskId = JSON.parse(taskOut).id;
    run(["add", "subtask", "--title=S", `--parent=${taskId}`, tmpDir]);

    // Read back to find the subtask id
    const prd = readPRD(tmpDir);
    const subtaskId = prd.items[0].children[0].children[0].children[0].id;

    const { stderr } = runExpectFail([
      "add",
      "Add something",
      `--parent=${subtaskId}`,
      tmpDir,
    ]);

    expect(stderr).toContain("subtask");
  }, CLI_E2E_TIMEOUT);

  it("smart mode with valid --parent scopes to parent", async () => {
    await useTemplate(tmpDir);
    const epicOut = run(["add", "epic", "--title=Existing Epic", "--format=json", tmpDir]);
    const epicId = JSON.parse(epicOut).id;

    // Smart mode with --parent triggers LLM analysis scoped to the parent
    const { stderr, stdout, timedOut } = runQuick([
      "add",
      "Add caching for API responses",
      `--parent=${epicId}`,
      tmpDir,
    ]);

    const combined = stderr + stdout;
    expect(
      combined.includes("Analyzing description") ||
      combined.includes("LLM analysis failed") ||
      combined.includes("claude CLI not found") ||
      timedOut,
    ).toBe(true);
  }, CLI_E2E_TIMEOUT);

  it("shows error without .rex/ for smart add", () => {
    const { stderr } = runExpectFail([
      "add",
      "Add user authentication with OAuth",
      tmpDir,
    ]);

    expect(stderr).toContain("rex init");
  });

  it("shows error when no arguments provided", () => {
    const { stderr } = runExpectFail(["add"]);

    expect(stderr).toContain("Usage:");
  });

  it("smart mode triggers for non-level first argument", async () => {
    await useTemplate(tmpDir);

    // Run with short timeout — we just want to verify routing to smart add
    // The command will either print "Analyzing description..." before the LLM call
    // or fail/timeout during the LLM call
    const { stderr, stdout, timedOut } = runQuick([
      "add",
      "Add user authentication with OAuth",
      tmpDir,
    ]);

    const combined = stderr + stdout;
    // Either it started the LLM analysis (showing the message before the call),
    // or the LLM call failed, or it timed out during the LLM call
    expect(
      combined.includes("Analyzing description") ||
      combined.includes("LLM analysis failed") ||
      combined.includes("claude CLI not found") ||
      timedOut,
    ).toBe(true);
  }, CLI_E2E_TIMEOUT);

  it("smart mode with --description flag", async () => {
    await useTemplate(tmpDir);

    const { stderr, stdout, timedOut } = runQuick([
      "add",
      "--description=Build caching layer",
      tmpDir,
    ]);

    const combined = stderr + stdout;
    expect(
      combined.includes("Analyzing description") ||
      combined.includes("LLM analysis failed") ||
      combined.includes("claude CLI not found") ||
      timedOut,
    ).toBe(true);
  }, CLI_E2E_TIMEOUT);

  it("non-level argument triggers smart mode, not manual mode error", () => {
    // "notavalidlevel" is not a valid level, so it triggers smart mode
    // without .rex/ it will show "rex init" error
    const { stderr, stdout } = runExpectFail([
      "add",
      "notavalidlevel",
      tmpDir,
    ]);

    const combined = stderr + stdout;
    // Smart mode tries to run and fails because no .rex/ (tmpDir has no .rex/)
    expect(combined).toContain("rex init");
  });
});

describe("rex add with multiple descriptions", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "rex-e2e-multi-desc-"));
    await stubLLM(tmpDir);
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("multiple positional descriptions trigger smart mode with multi label", async () => {
    await useTemplate(tmpDir);

    const { stderr, stdout, timedOut } = runQuick([
      "add",
      "Add user authentication",
      "Build admin dashboard",
      "Implement rate limiting",
      tmpDir,
    ]);

    const combined = stderr + stdout;
    // Should show multi-description message, or LLM call results/failures
    expect(
      combined.includes("Analyzing 3 descriptions") ||
      combined.includes("LLM analysis failed") ||
      combined.includes("claude CLI not found") ||
      timedOut,
    ).toBe(true);
  }, CLI_E2E_TIMEOUT);

  it("two descriptions route to multi-description mode", async () => {
    await useTemplate(tmpDir);

    const { stderr, stdout, timedOut } = runQuick([
      "add",
      "Add caching layer",
      "Build monitoring dashboard",
      tmpDir,
    ]);

    const combined = stderr + stdout;
    expect(
      combined.includes("Analyzing 2 descriptions") ||
      combined.includes("LLM analysis failed") ||
      combined.includes("claude CLI not found") ||
      timedOut,
    ).toBe(true);
  }, CLI_E2E_TIMEOUT);

  it("--description flag combined with positional args", async () => {
    await useTemplate(tmpDir);

    const { stderr, stdout, timedOut } = runQuick([
      "add",
      "Add auth",
      "--description=Build dashboard",
      tmpDir,
    ]);

    const combined = stderr + stdout;
    // Both descriptions should be collected (2 total)
    expect(
      combined.includes("Analyzing 2 descriptions") ||
      combined.includes("LLM analysis failed") ||
      combined.includes("claude CLI not found") ||
      timedOut,
    ).toBe(true);
  }, CLI_E2E_TIMEOUT);

  it("shows error without .rex/ for multi-description mode", () => {
    const { stderr } = runExpectFail([
      "add",
      "Add auth",
      "Build dashboard",
      tmpDir,
    ]);

    expect(stderr).toContain("rex init");
  });

  it("single description still works normally", async () => {
    await useTemplate(tmpDir);

    const { stderr, stdout, timedOut } = runQuick([
      "add",
      "Add user authentication with OAuth",
      tmpDir,
    ]);

    const combined = stderr + stdout;
    // Should show single-description message (no count)
    expect(
      combined.includes("Analyzing description") ||
      combined.includes("LLM analysis failed") ||
      combined.includes("claude CLI not found") ||
      timedOut,
    ).toBe(true);
    // Should NOT say "2 descriptions" (the dir isn't counted as a description)
    expect(combined).not.toContain("2 descriptions");
  }, CLI_E2E_TIMEOUT);
});

describe("rex add --file (idea import)", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "rex-e2e-idea-import-"));
    await stubLLM(tmpDir);
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("shows error without .rex/ for --file mode", async () => {
    const ideasFile = join(tmpDir, "ideas.txt");
    await writeFile(ideasFile, "maybe add dark mode\nadd caching");

    const { stderr } = runExpectFail([
      "add",
      `--file=${ideasFile}`,
      tmpDir,
    ]);

    expect(stderr).toContain("rex init");
  });

  it("routes --file flag to idea import mode", async () => {
    await useTemplate(tmpDir);

    const ideasFile = join(tmpDir, "ideas.txt");
    await writeFile(
      ideasFile,
      "maybe add dark mode\nalso need better error handling\nwhat about caching?",
    );

    // Run with short timeout — we just want to verify routing to idea import
    const { stderr, stdout, timedOut } = runQuick([
      "add",
      `--file=${ideasFile}`,
      tmpDir,
    ]);

    const combined = stderr + stdout;
    // Should show idea-specific message, or LLM call results/failures
    expect(
      combined.includes("Reading") ||
      combined.includes("ideas") ||
      combined.includes("Failed to process ideas file") ||
      combined.includes("claude CLI not found") ||
      timedOut,
    ).toBe(true);
  }, CLI_E2E_TIMEOUT);

  it("supports multiple --file flags", async () => {
    await useTemplate(tmpDir);

    const file1 = join(tmpDir, "ideas1.txt");
    const file2 = join(tmpDir, "ideas2.txt");
    await writeFile(file1, "add login page");
    await writeFile(file2, "add dashboard");

    const { stderr, stdout, timedOut } = runQuick([
      "add",
      `--file=${file1}`,
      `--file=${file2}`,
      tmpDir,
    ]);

    const combined = stderr + stdout;
    expect(
      combined.includes("ideas files") ||
      combined.includes("Reading") ||
      combined.includes("Failed to process ideas file") ||
      combined.includes("claude CLI not found") ||
      timedOut,
    ).toBe(true);
  }, CLI_E2E_TIMEOUT);

  it("--file works alongside a description", async () => {
    await useTemplate(tmpDir);

    const ideasFile = join(tmpDir, "ideas.txt");
    await writeFile(ideasFile, "add charts");

    // When both --file and description are provided, --file takes precedence
    const { stderr, stdout, timedOut } = runQuick([
      "add",
      `--file=${ideasFile}`,
      "also add reports",
      tmpDir,
    ]);

    const combined = stderr + stdout;
    expect(
      combined.includes("Reading") ||
      combined.includes("ideas") ||
      combined.includes("Failed to process ideas file") ||
      combined.includes("claude CLI not found") ||
      timedOut,
    ).toBe(true);
  }, CLI_E2E_TIMEOUT);

  it("--file=<path> without positional args routes correctly", async () => {
    await useTemplate(tmpDir);

    const ideasFile = join(tmpDir, "ideas.txt");
    await writeFile(ideasFile, "build a notifications system");

    // Only --file flag, no positional description
    const { stderr, stdout, timedOut } = runQuick([
      "add",
      `--file=${ideasFile}`,
      tmpDir,
    ]);

    const combined = stderr + stdout;
    // Should NOT show "Missing description" error
    expect(combined).not.toContain("Missing description");
    expect(combined).not.toContain("Missing level");
  }, CLI_E2E_TIMEOUT);

  it("positional .md file path auto-detected as file import", async () => {
    await useTemplate(tmpDir);

    const mdFile = join(tmpDir, "requirements.md");
    await writeFile(mdFile, `# Auth\n## Login\n- Validate credentials\n`);

    // Pass .md file as positional argument (no --file flag)
    const { stderr, stdout, timedOut } = runQuick([
      "add",
      mdFile,
      tmpDir,
    ]);

    const combined = stderr + stdout;
    // Should route to file processing, NOT treat as description text
    expect(combined).not.toContain("Missing description");
    expect(combined).not.toContain("Missing level");
    expect(
      combined.includes("Reading ideas file") ||
      combined.includes("Processing") ||
      combined.includes("Generated") ||
      combined.includes("proposal") ||
      combined.includes("claude CLI not found") ||
      combined.includes("Failed") ||
      timedOut,
    ).toBe(true);
  }, CLI_E2E_TIMEOUT);

  it("positional .txt file path auto-detected as file import", async () => {
    await useTemplate(tmpDir);

    const txtFile = join(tmpDir, "ideas.txt");
    await writeFile(txtFile, `Requirements:\n- Build the thing\n- Ship it\n`);

    const { stderr, stdout, timedOut } = runQuick([
      "add",
      txtFile,
      tmpDir,
    ]);

    const combined = stderr + stdout;
    expect(combined).not.toContain("Missing description");
    expect(combined).not.toContain("Missing level");
  }, CLI_E2E_TIMEOUT);

  it("non-existent .md path treated as description, not file", async () => {
    await useTemplate(tmpDir);

    // File does NOT exist — should be treated as description text
    const { stderr, stdout, timedOut } = runQuick([
      "add",
      "fake-file.md",
      tmpDir,
    ]);

    const combined = stderr + stdout;
    // Should route to description mode since the file doesn't exist
    expect(
      combined.includes("Analyzing description") ||
      combined.includes("LLM analysis failed") ||
      combined.includes("claude CLI not found") ||
      timedOut,
    ).toBe(true);
  }, CLI_E2E_TIMEOUT);
});

describe("rex add with piped stdin", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "rex-e2e-stdin-add-"));
    await stubLLM(tmpDir);
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("accepts piped stdin as description", async () => {
    await useTemplate(tmpDir);

    const result = spawnSync("node", [cliPath, "add", tmpDir], {
      env: hermeticEnv(),
      input: "Add a notifications system with email and push support",
      encoding: "utf-8",
      timeout: 3000,
    });

    const combined = (result.stderr ?? "") + (result.stdout ?? "");
    const timedOut = result.status === null && result.signal === "SIGTERM";
    expect(
      combined.includes("Analyzing description") ||
      combined.includes("LLM analysis failed") ||
      combined.includes("claude CLI not found") ||
      timedOut,
    ).toBe(true);
  }, CLI_E2E_TIMEOUT);

  it("piped multiline input is treated as single description", async () => {
    await useTemplate(tmpDir);

    const input = "Add user authentication\nwith OAuth and JWT support\nand password reset";
    const result = spawnSync("node", [cliPath, "add", tmpDir], {
      env: hermeticEnv(),
      input,
      encoding: "utf-8",
      timeout: 3000,
    });

    const combined = (result.stderr ?? "") + (result.stdout ?? "");
    const timedOut = result.status === null && result.signal === "SIGTERM";
    // Multiline piped input is a single description, not multiple
    expect(
      combined.includes("Analyzing description") ||
      combined.includes("LLM analysis failed") ||
      combined.includes("claude CLI not found") ||
      timedOut,
    ).toBe(true);
    expect(combined).not.toContain("3 descriptions");
  }, CLI_E2E_TIMEOUT);

  it("piped stdin combines with positional descriptions", async () => {
    await useTemplate(tmpDir);

    const result = spawnSync(
      "node",
      [cliPath, "add", "Build caching layer", tmpDir],
      {
        env: hermeticEnv(),
        input: "Add monitoring dashboard",
        encoding: "utf-8",
        timeout: 3000,
      },
    );

    const combined = (result.stderr ?? "") + (result.stdout ?? "");
    const timedOut = result.status === null && result.signal === "SIGTERM";
    // Should see 2 descriptions (1 positional + 1 from stdin)
    expect(
      combined.includes("Analyzing 2 descriptions") ||
      combined.includes("LLM analysis failed") ||
      combined.includes("claude CLI not found") ||
      timedOut,
    ).toBe(true);
  }, CLI_E2E_TIMEOUT);

  it("empty piped input is ignored", async () => {
    await useTemplate(tmpDir);

    const result = spawnSync(
      "node",
      [cliPath, "add", "Build caching layer", tmpDir],
      {
        env: hermeticEnv(),
        input: "",
        encoding: "utf-8",
        timeout: 3000,
      },
    );

    const combined = (result.stderr ?? "") + (result.stdout ?? "");
    const timedOut = result.status === null && result.signal === "SIGTERM";
    // With empty stdin, only the positional description counts
    expect(
      combined.includes("Analyzing description") ||
      combined.includes("LLM analysis failed") ||
      combined.includes("claude CLI not found") ||
      timedOut,
    ).toBe(true);
    expect(combined).not.toContain("2 descriptions");
  }, CLI_E2E_TIMEOUT);

  it("piped stdin without any other description triggers smart mode", async () => {
    await useTemplate(tmpDir);

    const result = spawnSync("node", [cliPath, "add", tmpDir], {
      env: hermeticEnv(),
      input: "Build a REST API for user management",
      encoding: "utf-8",
      timeout: 3000,
    });

    const combined = (result.stderr ?? "") + (result.stdout ?? "");
    const timedOut = result.status === null && result.signal === "SIGTERM";
    // Should NOT show "Missing description" error
    expect(combined).not.toContain("Missing description");
    expect(combined).not.toContain("Missing level");
    expect(
      combined.includes("Analyzing description") ||
      combined.includes("LLM analysis failed") ||
      combined.includes("claude CLI not found") ||
      timedOut,
    ).toBe(true);
  }, CLI_E2E_TIMEOUT);

  it("shows error with no piped input and no arguments", async () => {
    await useTemplate(tmpDir);

    // No stdin input, no positional args — should error
    const { stderr } = runExpectFail(["add", tmpDir]);

    expect(stderr).toContain("Usage:");
  });
});
