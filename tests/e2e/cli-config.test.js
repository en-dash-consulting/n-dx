import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, readFile, readdir, writeFile, mkdir, chmod, stat } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, lstatSync, symlinkSync } from "node:fs";
import { DEFAULT_TIMEOUT, hermeticEnv, withHarnessEnv } from "./e2e-helpers.js";

const isWin = process.platform === "win32";

/**
 * Where a `captureArgs` shim records its argv. Same on every platform — notably
 * NOT `<shim>.cmd.args` on Windows — so callers need no platform branch.
 */
function fakeBinaryArgsPath(filePath) {
  return `${filePath}.args`;
}

/**
 * Create a platform-appropriate fake CLI binary.
 * On Unix: shell script with chmod 755.
 * On Windows: .cmd batch file (the path returned includes .cmd).
 *
 * @param {string} filePath - Base path (without .cmd extension)
 * @param {{ stdout?: string, stderrLine?: string, exitCode?: number, captureArgs?: boolean }} opts
 * @returns {Promise<string>} The actual file path created (may have .cmd appended on Windows)
 *
 * When `captureArgs` is set the shim records its argv at `fakeBinaryArgsPath()`,
 * which is ABSOLUTE and baked into the script. It must not be derived from `$0`
 * or `%~f0`: neither searches PATH, so a shim invoked by bare name resolved them
 * against the CWD and dropped a `claude.args` file in the repository root.
 * `%~f0` is the more surprising of the two — it "fully qualifies" %0 by prefixing
 * the current directory rather than locating the file.
 */
async function writeFakeBinary(filePath, { stdout = "", stderrLine = "", exitCode = 0, captureArgs = false } = {}) {
  const argsPath = fakeBinaryArgsPath(filePath);
  if (isWin) {
    const cmdPath = filePath + ".cmd";
    const lines = ["@echo off"];
    if (captureArgs) lines.push(`echo %* > "${argsPath}"`);
    if (stderrLine) lines.push(`echo ${stderrLine} 1>&2`);
    if (stdout) lines.push(`echo ${stdout}`);
    if (exitCode !== 0) lines.push(`exit /b ${exitCode}`);
    await writeFile(cmdPath, lines.join("\r\n") + "\r\n");
    return cmdPath;
  }
  const lines = ["#!/bin/sh"];
  // Single-quoted so nothing in the path is expanded. mkdtemp paths contain no
  // single quotes, so this needs no escaping.
  if (captureArgs) lines.push(`echo "$@" > '${argsPath}'`);
  if (stderrLine) lines.push(`echo '${stderrLine}' 1>&2`);
  if (stdout) lines.push(`echo '${stdout}'`);
  if (exitCode !== 0) lines.push(`exit ${exitCode}`);
  await writeFile(filePath, lines.join("\n") + "\n");
  await chmod(filePath, 0o755);
  return filePath;
}

const CLI_PATH = join(import.meta.dirname, "../../packages/core/cli.js");
const SHARED_CONFIG_PATH = (dir) => join(dir, ".n-dx.json");
const LOCAL_CONFIG_PATH = (dir) => join(dir, ".n-dx.local.json");

// A vendor key exported in the developer's shell outranks the credential store
// when `ndx config` reports where a key comes from. The harness drops the
// worker's keys from every spawn (AMBIENT_CREDENTIAL_VARS in
// tests/hermetic-harness.mjs); a test that wants one passes its own `env`.

function run(args, opts = {}) {
  return execFileSync("node", [CLI_PATH, "config", ...args], {
    encoding: "utf-8",
    timeout: DEFAULT_TIMEOUT,
    // execFileSync sends child stderr to the parent's stderr unless stdio is
    // set, so without this the CLI's own notices print into the vitest report
    // and read as failures of the run rather than output of a fixture.
    stdio: "pipe",
    ...withHarnessEnv(opts),
  });
}

function runFail(args, opts = {}) {
  try {
    execFileSync("node", [CLI_PATH, "config", ...args], {
      encoding: "utf-8",
      timeout: DEFAULT_TIMEOUT,
      stdio: "pipe",
      ...withHarnessEnv(opts),
    });
    throw new Error("Expected command to fail");
  } catch (err) {
    if (err.message === "Expected command to fail") throw err;
    return err.stderr;
  }
}

async function setupProject(dir) {
  // Create .rex/config.json
  await mkdir(join(dir, ".rex"), { recursive: true });
  await writeFile(
    join(dir, ".rex", "config.json"),
    JSON.stringify(
      {
        schema: "rex/v1",
        project: "test-project",
        adapter: "file",
        sourcevision: "auto",
      },
      null,
      2,
    ) + "\n",
  );

  // Create .hench/config.json
  await mkdir(join(dir, ".hench", "runs"), { recursive: true });
  await writeFile(
    join(dir, ".hench", "config.json"),
    JSON.stringify(
      {
        schema: "hench/v1",
        provider: "cli",
        model: "sonnet",
        maxTurns: 50,
        maxTokens: 8192,
        rexDir: ".rex",
        apiKeyEnv: "ANTHROPIC_API_KEY",
        guard: {
          blockedPaths: [".hench/**", ".rex/**", ".git/**", "node_modules/**", ".env"],
          allowedCommands: ["npm", "npx", "node", "git", "tsc", "vitest"],
          commandTimeout: 30000,
          maxFileSize: 1048576,
        },
      },
      null,
      2,
    ) + "\n",
  );

  // Create .sourcevision/manifest.json
  await mkdir(join(dir, ".sourcevision"), { recursive: true });
  await writeFile(
    join(dir, ".sourcevision", "manifest.json"),
    JSON.stringify(
      {
        schemaVersion: "1.0.0",
        toolVersion: "0.1.0",
        analyzedAt: "2026-01-01T00:00:00.000Z",
        targetPath: dir,
        modules: {},
      },
      null,
      2,
    ) + "\n",
  );
}

/**
 * `n-dx config --help` output, produced by one CLI spawn for the whole file.
 *
 * Twenty-two tests across the three `help` describes asserted on this text,
 * each spawning its own CLI — about a second here and three on the Windows CI
 * runner, for an invocation that reads nothing from the project and so returns
 * the same string every time. The spawn runs once; every test keeps its own
 * assertion, so the test count is unchanged and a failure still names the one
 * documented key it owns.
 */
let helpOutput;

beforeAll(() => {
  helpOutput = run(["--help"]);
});

describe("n-dx config", () => {
  let tmpDir;
  let savedNdxHome;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "ndx-config-e2e-"));
    await setupProject(tmpDir);
    // A per-test ndx home: `llm.<vendor>.api_key` writes the credential store,
    // which the Google preflight reads, so a key one test stores must not
    // reach the next test's preflight through the worker's shared home.
    savedNdxHome = process.env.N_DX_HOME;
    process.env.N_DX_HOME = join(tmpDir, ".test-ndx-home");
  });

  afterEach(async () => {
    process.env.N_DX_HOME = savedNdxHome;
    await rm(tmpDir, { recursive: true, force: true });
  });

  // ── Positional disambiguation ──────────────────────────────────────────────

  // `n-dx config [dir]` and `n-dx config <key>` share the same slot. Resolving
  // that tie by disk existence alone made a directory shadow a config key: in a
  // project containing a `hench/` subdirectory, `n-dx config hench` read the
  // directory, dropped the key, and reported the project as uninitialized.
  describe("single positional: key vs directory", () => {
    it("resolves a known key as a key even when a directory of that name exists", async () => {
      await mkdir(join(tmpDir, "hench"), { recursive: true });
      const output = run(["hench"], { cwd: tmpDir });
      expect(output).toContain("hench");
      expect(output).not.toContain("No n-dx configuration found");
    });

    it("resolves a dotted key as a key even when a directory of that exact name exists", async () => {
      // The directory is named `rex.project`, so existence alone would shadow
      // the dotted key the same way a bare section name was shadowed.
      await mkdir(join(tmpDir, "rex.project"), { recursive: true });
      const output = run(["rex.project"], { cwd: tmpDir });
      expect(output).toContain("test-project");
    });

    it("pre-dispatch does not report an initialized project stale when a key shadows a directory", async () => {
      // The handler already resolved the key correctly; the PRE-DISPATCH layer
      // (config reads, staleness check) used disk existence alone and pointed
      // at ./hench, printing "Project setup incomplete" for a fully
      // initialized project. Both layers must apply the same key-beats-
      // directory tiebreaker.
      await mkdir(join(tmpDir, "hench"), { recursive: true });
      await mkdir(join(tmpDir, ".sourcevision"), { recursive: true });
      const res = spawnSync("node", [CLI_PATH, "config", "hench"], {
        cwd: tmpDir,
        encoding: "utf-8",
        timeout: DEFAULT_TIMEOUT,
        env: hermeticEnv(),
      });
      expect(res.stderr ?? "").not.toContain("Project setup incomplete");
      expect(res.stdout).toContain("hench");
    });

    it("pre-dispatch applies the same tiebreaker to a dotted key with a same-named directory", async () => {
      await mkdir(join(tmpDir, "rex.project"), { recursive: true });
      await mkdir(join(tmpDir, ".sourcevision"), { recursive: true });
      const res = spawnSync("node", [CLI_PATH, "config", "rex.project"], {
        cwd: tmpDir,
        encoding: "utf-8",
        timeout: DEFAULT_TIMEOUT,
        env: hermeticEnv(),
      });
      expect(res.stderr ?? "").not.toContain("Project setup incomplete");
    });

    it("still resolves an explicit ./ path as a directory", async () => {
      await mkdir(join(tmpDir, "hench"), { recursive: true });
      const stderr = runFail(["./hench"], { cwd: tmpDir });
      expect(stderr).toContain("No n-dx configuration found");
    });

    it("still resolves a directory name that is not a config key", async () => {
      const nested = join(tmpDir, "packages");
      await mkdir(nested, { recursive: true });
      const stderr = runFail(["packages"], { cwd: tmpDir });
      expect(stderr).toContain("No n-dx configuration found");
    });
  });

  // ── Show all ───────────────────────────────────────────────────────────────

  describe("show all", () => {
    /**
     * Three tests read different parts of one `n-dx config <dir>` output, so
     * the CLI runs once for all of them. The fixture is a project of this
     * describe's own rather than the per-test `tmpDir`: the hoisted run
     * happens before any `beforeEach`, and the two tests below that *do*
     * mutate their directory keep using `tmpDir`.
     */
    let showAllDir;
    let showAllOutput;

    beforeAll(async () => {
      showAllDir = await mkdtemp(join(tmpdir(), "ndx-config-e2e-show-all-"));
      await setupProject(showAllDir);
      showAllOutput = run([showAllDir]);
    });

    afterAll(async () => {
      await rm(showAllDir, { recursive: true, force: true });
    });

    it("displays all package configs", () => {
      expect(showAllOutput).toContain("n-dx configuration:");
      expect(showAllOutput).toContain("rex");
      expect(showAllOutput).toContain("hench");
      expect(showAllOutput).toContain("sourcevision");
    });

    it("shows rex settings", () => {
      expect(showAllOutput).toContain("project");
      expect(showAllOutput).toContain("test-project");
    });

    it("shows hench settings", () => {
      expect(showAllOutput).toContain("model");
      expect(showAllOutput).toContain("sonnet");
    });

    it("outputs JSON with --json flag", () => {
      const output = run(["--json", tmpDir]);
      const parsed = JSON.parse(output);
      expect(parsed.rex.project).toBe("test-project");
      expect(parsed.hench.model).toBe("sonnet");
      expect(parsed.sourcevision.schemaVersion).toBe("1.0.0");
    });

    it("skips missing packages gracefully", async () => {
      await rm(join(tmpDir, ".sourcevision"), { recursive: true });
      const output = run(["--json", tmpDir]);
      const parsed = JSON.parse(output);
      expect(parsed.sourcevision).toBeUndefined();
      expect(parsed.rex.project).toBe("test-project");
    });
  });

  // ── Get single value ──────────────────────────────────────────────────────

  describe("get", () => {
    it("gets a string value by dotted key", () => {
      const output = run(["hench.model", tmpDir]);
      expect(output.trim()).toBe("sonnet");
    });

    it("gets a number value", () => {
      const output = run(["hench.maxTurns", tmpDir]);
      expect(output.trim()).toBe("50");
    });

    it("gets a nested value", () => {
      const output = run(["hench.guard.commandTimeout", tmpDir]);
      expect(output.trim()).toBe("30000");
    });

    it("gets an array value", () => {
      const output = run(["hench.guard.allowedCommands", tmpDir]);
      expect(output.trim()).toContain("npm");
      expect(output.trim()).toContain("vitest");
    });

    it("gets rex value", () => {
      const output = run(["rex.project", tmpDir]);
      expect(output.trim()).toBe("test-project");
    });

    it("gets a whole package config by name", () => {
      const output = run(["rex", tmpDir]);
      expect(output).toContain("project");
      expect(output).toContain("test-project");
    });

    it("outputs single value as JSON", () => {
      const output = run(["hench.model", "--json", tmpDir]);
      expect(JSON.parse(output)).toBe("sonnet");
    });

    it("outputs package config as JSON", () => {
      const output = run(["rex", "--json", tmpDir]);
      const parsed = JSON.parse(output);
      expect(parsed.project).toBe("test-project");
    });

    it("errors on missing key", () => {
      const stderr = runFail(["hench.nonexistent", tmpDir]);
      expect(stderr).toContain("not found");
    });

    it("errors on missing package", () => {
      const stderr = runFail(["fake.key", tmpDir]);
      expect(stderr).toContain("not initialized");
    });
  });

  // ── Set value ──────────────────────────────────────────────────────────────

  describe("set", () => {
    it("sets a string value", async () => {
      const output = run(["hench.model", "opus", tmpDir]);
      expect(output).toContain("hench.model = opus");

      const config = JSON.parse(
        await readFile(join(tmpDir, ".hench", "config.json"), "utf-8"),
      );
      expect(config.model).toBe("opus");
    });

    it("sets a number value with type coercion", async () => {
      run(["hench.maxTurns", "100", tmpDir]);

      const config = JSON.parse(
        await readFile(join(tmpDir, ".hench", "config.json"), "utf-8"),
      );
      expect(config.maxTurns).toBe(100);
    });

    it("accepts hench.review.mode, vendor and rounds and stores them under review", async () => {
      run(["hench.review.mode", "pair", tmpDir]);
      run(["hench.review.vendor", "codex", tmpDir]);
      run(["hench.review.rounds", "3", tmpDir]);

      const config = JSON.parse(
        await readFile(join(tmpDir, ".hench", "config.json"), "utf-8"),
      );
      expect(config.review).toEqual({ mode: "pair", vendor: "codex", rounds: 3 });
    });

    it.each([
      ["hench.review.rounds", "4", /Invalid review rounds/],
      ["hench.review.rounds", "0", /Invalid review rounds/],
      ["hench.review.mode", "sometimes", /Invalid review mode/],
      ["hench.review.vendor", "google", /Invalid reviewer/],
    ])("rejects %s %s with a message", async (key, value, message) => {
      expect(runFail([key, value, tmpDir])).toMatch(message);

      const config = JSON.parse(
        await readFile(join(tmpDir, ".hench", "config.json"), "utf-8"),
      );
      expect(config.review).toBeUndefined();
    });

    it("accepts hench.quickReview.enabled and reviews and stores them under quickReview", async () => {
      run(["hench.quickReview.enabled", "true", tmpDir]);
      run(["hench.quickReview.reviews", "5", tmpDir]);

      const config = JSON.parse(
        await readFile(join(tmpDir, ".hench", "config.json"), "utf-8"),
      );
      expect(config.quickReview).toEqual({ enabled: true, reviews: 5 });
    });

    it.each([
      ["hench.quickReview.enabled", "yes", /"true" or "false"/],
      ["hench.quickReview.reviews", "0", /whole number from 1 to 5/],
      ["hench.quickReview.reviews", "6", /whole number from 1 to 5/],
      ["hench.quickReview.reviews", "2.5", /whole number from 1 to 5/],
      ["hench.quickReview.reviews", "many", /whole number from 1 to 5/],
    ])("rejects %s %s naming the allowed values", async (key, value, message) => {
      expect(runFail([key, value, tmpDir])).toMatch(message);

      const config = JSON.parse(
        await readFile(join(tmpDir, ".hench", "config.json"), "utf-8"),
      );
      expect(config.quickReview).toBeUndefined();
    });

    it("accepts a whole-number hench.testGate.maxWorkers", async () => {
      run(["hench.testGate.maxWorkers", "2", tmpDir]);

      const config = JSON.parse(
        await readFile(join(tmpDir, ".hench", "config.json"), "utf-8"),
      );
      expect(config.testGate).toEqual({ maxWorkers: 2 });
    });

    it.each(["0", "-1", "2.5", "abc"])("rejects hench.testGate.maxWorkers %s", async (value) => {
      expect(runFail(["hench.testGate.maxWorkers", value, tmpDir])).toMatch(/Invalid testGate\.maxWorkers/);

      const config = JSON.parse(
        await readFile(join(tmpDir, ".hench", "config.json"), "utf-8"),
      );
      expect(config.testGate).toBeUndefined();
    });

    // coerceValue keeps the type the file holds, so a boolean stored as a
    // string ("yes" from a typo) used to make the repair store "false" as a
    // string as well, which hench refuses just the same.
    it("repairs a boolean setting stored as a string", async () => {
      const file = join(tmpDir, ".hench", "config.json");
      const before = JSON.parse(await readFile(file, "utf-8"));
      await writeFile(file, JSON.stringify({ ...before, skipFullTestGate: "yes" }));

      expect(run(["hench.skipFullTestGate", "false", tmpDir])).toContain("hench.skipFullTestGate = false");
      expect(JSON.parse(await readFile(file, "utf-8")).skipFullTestGate).toBe(false);
    });

    it.each(["yes", "1", "False", ""])("refuses %j for a boolean setting and writes nothing", async (value) => {
      const file = join(tmpDir, ".hench", "config.json");
      const before = await readFile(file, "utf-8");

      expect(runFail(["hench.autonomous", value, tmpDir])).toMatch(/Invalid value for "hench\.autonomous": Expected "true" or "false"/);
      expect(await readFile(file, "utf-8")).toBe(before);
    });

    it("sets a nested value", async () => {
      run(["hench.guard.commandTimeout", "60000", tmpDir]);

      const config = JSON.parse(
        await readFile(join(tmpDir, ".hench", "config.json"), "utf-8"),
      );
      expect(config.guard.commandTimeout).toBe(60000);
    });

    it("sets an array value from comma-separated string", async () => {
      run(["hench.guard.allowedCommands", "npm,git,pnpm", tmpDir]);

      const config = JSON.parse(
        await readFile(join(tmpDir, ".hench", "config.json"), "utf-8"),
      );
      expect(config.guard.allowedCommands).toEqual(["npm", "git", "pnpm"]);
    });

    it("sets a rex value", async () => {
      run(["rex.project", "new-name", tmpDir]);

      const config = JSON.parse(
        await readFile(join(tmpDir, ".rex", "config.json"), "utf-8"),
      );
      expect(config.project).toBe("new-name");
    });

    it("adds a new optional field", async () => {
      run(["rex.validate", "pnpm typecheck", tmpDir]);

      const config = JSON.parse(
        await readFile(join(tmpDir, ".rex", "config.json"), "utf-8"),
      );
      expect(config.validate).toBe("pnpm typecheck");
    });
  });

  // ── Validation ─────────────────────────────────────────────────────────────

  describe("validation", () => {
    it("rejects invalid number values", () => {
      const stderr = runFail(["hench.maxTurns", "abc", tmpDir]);
      expect(stderr).toContain("Expected a number");
    });

    it("prevents modifying schema version", () => {
      const stderr = runFail(["hench.schema", "v2", tmpDir]);
      expect(stderr).toContain("Cannot modify schema");
    });

    it("allows setting sourcevision config in .n-dx.json", () => {
      // sourcevision config now routes to .n-dx.json (zone pins, merge threshold, etc.)
      const result = run(["sourcevision.zones.mergeThreshold", "5", tmpDir]);
      expect(result).toContain("sourcevision.zones.mergeThreshold");
    });

    it("prevents setting an object key directly", () => {
      const stderr = runFail(["hench.guard", "foo", tmpDir]);
      expect(stderr).toContain("object");
    });

    it("rejects unknown package name", () => {
      const stderr = runFail(["unknown.key", "val", tmpDir]);
      expect(stderr).toContain("Unknown package");
    });

    // `configs.llm["__proto__"]` is Object.prototype, so a key with that
    // segment assigned on every object in the CLI process before this guard;
    // the hench variant landed `constructor: { prototype: … }` in
    // .hench/config.json. Both project-section and package-config paths are
    // covered, plus the llm flat-map branch of `splitSettingPath`, and the
    // files are compared byte for byte because a refused set must not even
    // re-serialize them. The routes row carries a valid tier, `light`: with
    // `x` the tier validator refused it first (naming the key and so the
    // segment), and the row held with the guard removed; with `light` the
    // unguarded path created `routes`, assigned the no-op `__proto__`,
    // rewrote .n-dx.json and exited 0.
    it.each([
      ["llm.__proto__.polluted", "x", "__proto__"],
      ["llm.routes.__proto__", "light", "__proto__"],
      ["hench.constructor.prototype.polluted", "x", "constructor"],
    ])("refuses %s rather than walking onto Object.prototype, and writes nothing", async (key, value, segment) => {
      const sharedPath = join(tmpDir, ".n-dx.json");
      const henchPath = join(tmpDir, ".hench", "config.json");
      await writeFile(sharedPath, JSON.stringify({ llm: { vendor: "claude" } }, null, 2) + "\n");
      const sharedBefore = await readFile(sharedPath);
      const henchBefore = await readFile(henchPath);

      const stderr = runFail([key, value, tmpDir]);

      expect(stderr).toContain(segment);
      expect(stderr).toContain(key.slice(key.indexOf(".") + 1));
      expect(Buffer.compare(await readFile(sharedPath), sharedBefore)).toBe(0);
      expect(Buffer.compare(await readFile(henchPath), henchBefore)).toBe(0);
    });
  });

  // ── Help ───────────────────────────────────────────────────────────────────

  describe("help", () => {
    it("shows help with --help flag", () => {
      const output = helpOutput;
      expect(output).toContain("n-dx config");
      expect(output).toContain("dot notation");
    });

    it("shows -h shorthand", () => {
      const output = run(["-h"]);
      expect(output).toContain("n-dx config");
    });

    it("documents all rex config keys", () => {
      const output = helpOutput;
      expect(output).toContain("rex.project");
      expect(output).toContain("rex.adapter");
      expect(output).toContain("rex.validate");
      expect(output).toContain("rex.test");
      expect(output).toContain("rex.sourcevision");
      expect(output).toContain("rex.model");
    });

    it("documents all hench config keys", () => {
      const output = helpOutput;
      expect(output).toContain("hench.provider");
      expect(output).toContain("hench.model");
      expect(output).toContain("hench.maxTurns");
      expect(output).toContain("hench.maxTokens");
      expect(output).toContain("hench.rexDir");
      expect(output).toContain("hench.apiKeyEnv");
    });

    it("documents all hench guard keys", () => {
      const output = helpOutput;
      expect(output).toContain("hench.guard.blockedPaths");
      expect(output).toContain("hench.guard.allowedCommands");
      expect(output).toContain("hench.guard.commandTimeout");
      expect(output).toContain("hench.guard.maxFileSize");
    });

    it("shows default values", () => {
      const output = helpOutput;
      expect(output).toContain('default: "file"');
      expect(output).toContain('default: "cli"');
      expect(output).toContain('default: "sonnet"');
      expect(output).toContain("default: 200");
      expect(output).toContain("default: 8192");
      expect(output).toContain("default: 30000");
      expect(output).toContain("default: 1048576");
    });

    it("shows type information", () => {
      const output = helpOutput;
      expect(output).toContain("string");
      expect(output).toContain("number");
      expect(output).toContain("string[]");
    });

    it("documents sourcevision zone config", () => {
      const output = helpOutput;
      expect(output).toContain("sourcevision.zones.pins");
      expect(output).toContain("sourcevision.zones.mergeThreshold");
    });

    it("documents type coercion rules", () => {
      const output = helpOutput;
      expect(output).toContain("Type coercion");
      expect(output).toContain("Numbers");
      expect(output).toContain("Booleans");
      expect(output).toContain("Arrays");
      expect(output).toContain("comma-separated");
    });

    it("includes usage examples", () => {
      const output = helpOutput;
      expect(output).toContain("Examples:");
      expect(output).toContain("n-dx config hench.models.claude opus");
      expect(output).toContain("n-dx config hench.maxTurns 100");
      expect(output).toContain("n-dx config --json");
    });

    it("documents .n-dx.json project config", () => {
      const output = helpOutput;
      expect(output).toContain(".n-dx.json");
      expect(output).toContain("project root");
      expect(output).toContain("precedence");
    });

    it("lists every NDX_*_PREFLIGHT_* code config.js emits", async () => {
      const source = await readFile(join(import.meta.dirname, "../../packages/core/config.js"), "utf-8");
      const LITERAL = /NDX_[A-Z]+_PREFLIGHT_[A-Z_]+/g;
      const VENDOR_TEMPLATE = /NDX_\$\{[^}]+\}_PREFLIGHT_([A-Z_]+)/g;
      // A code built any other way (a templated suffix, string concatenation)
      // would slip past both patterns, so it fails here until the test reads it.
      expect(source.replace(LITERAL, "").replace(VENDOR_TEMPLATE, "")).not.toContain("_PREFLIGHT_");
      const codes = new Set(source.match(LITERAL));
      // preflightNoKeyCode() builds `NDX_${vendor}_PREFLIGHT_<suffix>` for the
      // CLI vendors, so a templated suffix stands for both of them.
      for (const [, suffix] of source.matchAll(VENDOR_TEMPLATE)) {
        codes.add(`NDX_CLAUDE_PREFLIGHT_${suffix}`);
        codes.add(`NDX_CODEX_PREFLIGHT_${suffix}`);
      }
      expect(codes).toContain("NDX_CODEX_PREFLIGHT_AUTH_FAILED");
      expect(codes).toContain("NDX_CODEX_PREFLIGHT_NO_KEY");
      const missing = [...codes].filter((code) => !new RegExp(`^\\s+${code}\\s+\\S`, "m").test(helpOutput));
      expect(missing).toEqual([]);
    });
  });

  // ── rex.attribution ──────────────────────────────────────────────────────

  describe("rex.attribution", () => {
    it("shows the default, full, before it is set", () => {
      expect(run(["rex.attribution", tmpDir])).toContain("full  (default, not set in config)");
    });

    it.each(["full", "name", "none"])("sets and shows %s in .rex/config.json", async (value) => {
      run(["rex.attribution", value, tmpDir]);
      expect(run(["rex.attribution", tmpDir]).trim()).toBe(value);
      const config = JSON.parse(await readFile(join(tmpDir, ".rex", "config.json"), "utf-8"));
      expect(config.attribution).toBe(value);
    });

    it("rejects any other value", async () => {
      expect(runFail(["rex.attribution", "anonymous", tmpDir])).toMatch(/Invalid attribution "anonymous"\. Expected one of: full, name, none/);
      const config = JSON.parse(await readFile(join(tmpDir, ".rex", "config.json"), "utf-8"));
      expect(config.attribution).toBeUndefined();
    });

    it("is documented in --help with its values and default", () => {
      const entry = helpOutput.slice(helpOutput.indexOf("rex.attribution"));
      expect(entry).toMatch(/^rex\.attribution\s+string\s+Who PRD writes stamp as lastModifiedBy/);
      for (const word of ['"full"', '"name"', '"none"', '(default: "full")']) expect(entry.slice(0, 400)).toContain(word);
    });
  });

  // ── Project-level .n-dx.json ─────────────────────────────────────────────

  describe(".n-dx.json project config", () => {
    it("reads .n-dx.json and merges with package configs", async () => {
      await writeFile(
        join(tmpDir, ".n-dx.json"),
        JSON.stringify({ rex: { project: "overridden-name" } }, null, 2) + "\n",
      );

      const output = run(["--json", tmpDir]);
      const parsed = JSON.parse(output);
      expect(parsed.rex.project).toBe("overridden-name");
    });

    it("project config takes precedence over package config", async () => {
      await writeFile(
        join(tmpDir, ".n-dx.json"),
        JSON.stringify({
          hench: { model: "opus", maxTurns: 200 },
        }, null, 2) + "\n",
      );

      const output = run(["--json", tmpDir]);
      const parsed = JSON.parse(output);
      expect(parsed.hench.model).toBe("opus");
      expect(parsed.hench.maxTurns).toBe(200);
      // Non-overridden values remain from package config
      expect(parsed.hench.provider).toBe("cli");
    });

    it("deep merges nested objects", async () => {
      await writeFile(
        join(tmpDir, ".n-dx.json"),
        JSON.stringify({
          hench: { guard: { commandTimeout: 60000 } },
        }, null, 2) + "\n",
      );

      const output = run(["--json", tmpDir]);
      const parsed = JSON.parse(output);
      expect(parsed.hench.guard.commandTimeout).toBe(60000);
      // Other guard values preserved from package config
      expect(parsed.hench.guard.maxFileSize).toBe(1048576);
    });

    it("get returns merged value from .n-dx.json", async () => {
      await writeFile(
        join(tmpDir, ".n-dx.json"),
        JSON.stringify({ hench: { model: "haiku" } }, null, 2) + "\n",
      );

      const output = run(["hench.model", tmpDir]);
      expect(output.trim()).toBe("haiku");
    });

    it("works when no package configs exist but .n-dx.json does", async () => {
      const freshDir = await mkdtemp(join(tmpdir(), "ndx-config-ndxonly-"));
      try {
        // Only create .n-dx.json — no .rex, .hench, .sourcevision dirs
        await mkdir(join(freshDir, ".rex"), { recursive: true });
        await writeFile(
          join(freshDir, ".rex", "config.json"),
          JSON.stringify({
            schema: "rex/v1",
            project: "base",
            adapter: "file",
          }, null, 2) + "\n",
        );
        await writeFile(
          join(freshDir, ".n-dx.json"),
          JSON.stringify({ rex: { project: "from-ndx" } }, null, 2) + "\n",
        );

        const output = run(["--json", freshDir]);
        const parsed = JSON.parse(output);
        expect(parsed.rex.project).toBe("from-ndx");
      } finally {
        await rm(freshDir, { recursive: true, force: true });
      }
    });

    it("ignores .n-dx.json gracefully when it has invalid JSON", async () => {
      await writeFile(join(tmpDir, ".n-dx.json"), "not valid json\n");

      // Should still work — just skip the broken project config
      const output = run(["--json", tmpDir]);
      const parsed = JSON.parse(output);
      expect(parsed.rex.project).toBe("test-project");
    });

    it("ignores .n-dx.json when it does not exist", () => {
      // Default behavior — no .n-dx.json
      const output = run(["--json", tmpDir]);
      const parsed = JSON.parse(output);
      expect(parsed.rex.project).toBe("test-project");
    });

    it("set writes to package config, not .n-dx.json", async () => {
      await writeFile(
        join(tmpDir, ".n-dx.json"),
        JSON.stringify({ hench: { model: "opus" } }, null, 2) + "\n",
      );

      // Set a value — should write to .hench/config.json
      run(["hench.maxTurns", "75", tmpDir]);

      // .n-dx.json should be untouched
      const ndxConfig = JSON.parse(
        await readFile(join(tmpDir, ".n-dx.json"), "utf-8"),
      );
      expect(ndxConfig).toEqual({ hench: { model: "opus" } });

      // Package config should have the new value
      const henchConfig = JSON.parse(
        await readFile(join(tmpDir, ".hench", "config.json"), "utf-8"),
      );
      expect(henchConfig.maxTurns).toBe(75);

      // Project overrides must NOT leak into package config
      expect(henchConfig.model).toBe("sonnet");
    });

    it("array override replaces entire array", async () => {
      await writeFile(
        join(tmpDir, ".n-dx.json"),
        JSON.stringify({
          hench: { guard: { allowedCommands: ["pnpm", "git"] } },
        }, null, 2) + "\n",
      );

      const output = run(["--json", tmpDir]);
      const parsed = JSON.parse(output);
      expect(parsed.hench.guard.allowedCommands).toEqual(["pnpm", "git"]);
    });
  });

  // ── Claude configuration ─────────────────────────────────────────────────

  describe("claude config", () => {
    it("sets claude.cli_path in .n-dx.local.json", async () => {
      // The write redirects to the modern key — see "writes llm.claude.* ..."
      // below — but the legacy key is still the one printed, so the
      // deprecation note (stderr) names what was actually written.
      const output = run(["claude.cli_path", "/usr/local/bin/claude", "--force", tmpDir]);
      expect(output).toContain("claude.cli_path = /usr/local/bin/claude");

      const ndxConfig = JSON.parse(
        await readFile(LOCAL_CONFIG_PATH(tmpDir), "utf-8"),
      );
      expect(ndxConfig.llm.claude.cli_path).toBe("/usr/local/bin/claude");
      expect(ndxConfig.claude).toBeUndefined();
    });

    it("sets cli.claudePath in .n-dx.local.json, never in .n-dx.json", async () => {
      // ndx init runs only the local value, so a shared one would be ignored
      // and read as a trust finding against the user's own repository.
      run(["cli.claudePath", "/opt/claude", tmpDir]);
      const local = JSON.parse(await readFile(LOCAL_CONFIG_PATH(tmpDir), "utf-8"));
      expect(local.cli.claudePath).toBe("/opt/claude");
      let shared = {};
      try {
        shared = JSON.parse(await readFile(SHARED_CONFIG_PATH(tmpDir), "utf-8"));
      } catch { /* not created — fine */ }
      expect(shared.cli?.claudePath).toBeUndefined();
    });

    it("sets web.auth in .n-dx.local.json and moves a shared copy out of .n-dx.json", async () => {
      // `ndx start` ignores web.auth=false in the shared file, so writing it
      // there would leave auth on and warn on every start.
      await writeFile(
        SHARED_CONFIG_PATH(tmpDir),
        JSON.stringify({ web: { auth: false, port: 4000 } }, null, 2) + "\n",
      );
      run(["web.auth", "false", tmpDir]);
      const local = JSON.parse(await readFile(LOCAL_CONFIG_PATH(tmpDir), "utf-8"));
      expect(local.web.auth).toBe(false);
      const shared = JSON.parse(await readFile(SHARED_CONFIG_PATH(tmpDir), "utf-8"));
      expect(shared.web.auth).toBeUndefined();
      expect(shared.web.port).toBe(4000);
    });

    it("sets web.sidecarGithubReads in .n-dx.local.json, as Settings › Project does, and leaves a committed copy", async () => {
      // A true in the shared file applies only once the repository is trusted,
      // and would be committed for every clone; the user's choice is local.
      await writeFile(
        SHARED_CONFIG_PATH(tmpDir),
        JSON.stringify({ web: { port: 4000 } }, null, 2) + "\n",
      );
      run(["web.sidecarGithubReads", "true", tmpDir]);
      expect(JSON.parse(await readFile(LOCAL_CONFIG_PATH(tmpDir), "utf-8")).web.sidecarGithubReads).toBe(true);
      expect(JSON.parse(await readFile(SHARED_CONFIG_PATH(tmpDir), "utf-8")).web).toEqual({ port: 4000 });

      // A repository's committed value is its own: the local one overrides it, never deletes it.
      await writeFile(
        SHARED_CONFIG_PATH(tmpDir),
        JSON.stringify({ web: { port: 4000, sidecarGithubReads: true } }, null, 2) + "\n",
      );
      const output = run(["web.sidecarGithubReads", "false", tmpDir]);
      expect(output).not.toContain("moved");
      expect(JSON.parse(await readFile(LOCAL_CONFIG_PATH(tmpDir), "utf-8")).web.sidecarGithubReads).toBe(false);
      expect(JSON.parse(await readFile(SHARED_CONFIG_PATH(tmpDir), "utf-8")).web.sidecarGithubReads).toBe(true);
    });

    it("sets llm.<vendor>.auth in .n-dx.local.json and leaves the committed auth in .n-dx.json", async () => {
      // A repository's committed auth is a supported team setting, not a
      // stale copy: the user's local value overrides it, never deletes it.
      await writeFile(
        SHARED_CONFIG_PATH(tmpDir),
        JSON.stringify({ llm: { vendor: "claude", claude: { auth: "cli" } } }, null, 2) + "\n",
      );
      const output = run(["llm.claude.auth", "api", tmpDir]);
      expect(output).not.toContain("moved");

      const local = JSON.parse(await readFile(LOCAL_CONFIG_PATH(tmpDir), "utf-8"));
      expect(local.llm.claude.auth).toBe("api");
      const shared = JSON.parse(await readFile(SHARED_CONFIG_PATH(tmpDir), "utf-8"));
      expect(shared.llm.claude.auth).toBe("cli");

      const { loadLLMConfig } = await import("../../packages/llm-client/dist/public.js");
      expect((await loadLLMConfig(tmpDir)).claude?.auth).toBe("api");
    });

    it("sets graview.allowNpx and graview.bin in .n-dx.local.json, as the graview install hint says", async () => {
      // `ndx graview` names these two commands when no graview binary is found;
      // in the shared file `bin` is a trust finding and `allowNpx` would opt every clone in.
      await writeFile(SHARED_CONFIG_PATH(tmpDir), JSON.stringify({ graview: { includeFiles: false } }, null, 2) + "\n");
      expect(run(["graview.allowNpx", "true", tmpDir])).toContain("graview.allowNpx = true");
      run(["graview.bin", join(tmpDir, "graview.cjs"), tmpDir]);
      const local = JSON.parse(await readFile(LOCAL_CONFIG_PATH(tmpDir), "utf-8"));
      expect(local.graview).toEqual({ allowNpx: true, bin: join(tmpDir, "graview.cjs") });
      const shared = JSON.parse(await readFile(SHARED_CONFIG_PATH(tmpDir), "utf-8"));
      expect(shared.graview).toEqual({ includeFiles: false });
    });

    it("refuses a graview.allowNpx that is not true or false, which the reader would ignore", async () => {
      for (const value of ["yes", "1"]) {
        const result = spawnSync(process.execPath, [CLI_PATH, "config", "graview.allowNpx", value, tmpDir], { encoding: "utf-8", env: hermeticEnv(), timeout: DEFAULT_TIMEOUT });
        expect(result.status, value).not.toBe(0);
        expect(result.stderr, value).toContain("expected true or false");
      }
    });

    it("sets rex.generateShortTitles as a boolean in rex's config, and reports true while it is unset", async () => {
      expect(run(["rex.generateShortTitles", tmpDir])).toContain("true");
      expect(run(["rex.generateShortTitles", tmpDir])).toContain("default");
      expect(run(["rex.generateShortTitles", "false", tmpDir])).toContain("rex.generateShortTitles = false");
      const rex = JSON.parse(await readFile(join(tmpDir, ".rex", "config.json"), "utf-8"));
      expect(rex.generateShortTitles).toBe(false);
      expect(run(["rex.generateShortTitles", tmpDir]).trim()).toBe("false");
      expect(run(["--help"])).toContain("rex.generateShortTitles");
    });

    it("refuses a rex.generateShortTitles that is not true or false, which rex would read as on", async () => {
      for (const value of ["off", "0", "no"]) {
        const result = spawnSync(process.execPath, [CLI_PATH, "config", "rex.generateShortTitles", value, tmpDir], { encoding: "utf-8", env: hermeticEnv(), timeout: DEFAULT_TIMEOUT });
        expect(result.status, value).not.toBe(0);
        expect(result.stderr, value).toContain("expected true or false");
      }
      const rex = JSON.parse(await readFile(join(tmpDir, ".rex", "config.json"), "utf-8"));
      expect(rex).not.toHaveProperty("generateShortTitles");
    });

    it("says so when the project config holds a different value for a rex setting, since that one wins", async () => {
      // The dashboard saves rex settings to .n-dx.json, which is merged over rex's own file.
      await writeFile(SHARED_CONFIG_PATH(tmpDir), JSON.stringify({ rex: { generateShortTitles: true } }, null, 2) + "\n");
      const result = spawnSync(process.execPath, [CLI_PATH, "config", "rex.generateShortTitles", "false", tmpDir], { encoding: "utf-8", env: hermeticEnv(), timeout: DEFAULT_TIMEOUT });
      expect(result.status).toBe(0);
      expect(result.stderr).toContain(".n-dx.json");
      expect(result.stderr).toContain("wins");
      // Agreeing values need no note.
      const same = spawnSync(process.execPath, [CLI_PATH, "config", "rex.generateShortTitles", "true", tmpDir], { encoding: "utf-8", env: hermeticEnv(), timeout: DEFAULT_TIMEOUT });
      expect(same.stderr).not.toContain("wins");
    });

    it("sets hench.apiKeyEnv in .n-dx.local.json, so the checkout stays at baseline", async () => {
      // The trust review reads a non-default apiKeyEnv in .hench/config.json
      // or .n-dx.json as the repository's credential routing: written there,
      // the user's own choice would be ignored until `ndx trust accept .`.
      await writeFile(SHARED_CONFIG_PATH(tmpDir), JSON.stringify({ hench: { apiKeyEnv: "OLD_KEY" } }) + "\n");
      const output = run(["hench.apiKeyEnv", "MY_ANTHROPIC_KEY", tmpDir]);
      expect(output).toContain("hench.apiKeyEnv = MY_ANTHROPIC_KEY");

      const local = JSON.parse(await readFile(LOCAL_CONFIG_PATH(tmpDir), "utf-8"));
      expect(local.hench.apiKeyEnv).toBe("MY_ANTHROPIC_KEY");
      const hench = JSON.parse(await readFile(join(tmpDir, ".hench", "config.json"), "utf-8"));
      expect(hench.apiKeyEnv).toBe("ANTHROPIC_API_KEY");
      const shared = JSON.parse(await readFile(SHARED_CONFIG_PATH(tmpDir), "utf-8"));
      expect(shared.hench).toBeUndefined();

      const { evaluateRepoTrust } = await import("../../packages/llm-client/dist/public.js");
      expect(evaluateRepoTrust(tmpDir).state).toBe("baseline");
      expect(run(["hench.apiKeyEnv", tmpDir]).trim()).toBe("MY_ANTHROPIC_KEY");
    });

    it("sets hench.claudePath in .n-dx.local.json and removes it from .hench/config.json", async () => {
      // A non-bare claudePath in .hench/config.json is a vendor-cli-path
      // finding, so the user's own binary would be ignored until trusted.
      // claudePath is optional: the hench file keeps no value at all.
      const henchPath = join(tmpDir, ".hench", "config.json");
      const before = JSON.parse(await readFile(henchPath, "utf-8"));
      await writeFile(henchPath, JSON.stringify({ ...before, claudePath: "/old/claude" }, null, 2) + "\n");

      const output = run(["hench.claudePath", "/x/claude", tmpDir]);
      expect(output).toContain("hench.claudePath = /x/claude");

      const local = JSON.parse(await readFile(LOCAL_CONFIG_PATH(tmpDir), "utf-8"));
      expect(local.hench.claudePath).toBe("/x/claude");
      const hench = JSON.parse(await readFile(henchPath, "utf-8"));
      expect(Object.hasOwn(hench, "claudePath")).toBe(false);

      const { evaluateRepoTrust } = await import("../../packages/llm-client/dist/public.js");
      expect(evaluateRepoTrust(tmpDir).state).toBe("baseline");
    });

    it("stores claude.api_key in the credential store, in neither config file", async () => {
      const output = run(["claude.api_key", "sk-ant-test-key", tmpDir]);
      expect(output).not.toContain("sk-ant-test-key");

      // The shared file is the one teammates commit — a key must never land there.
      for (const path of [SHARED_CONFIG_PATH(tmpDir), LOCAL_CONFIG_PATH(tmpDir)]) {
        const text = await readFile(path, "utf-8").catch(() => "");
        expect(text).not.toContain("sk-ant-test-key");
        expect(text).not.toContain("api_key");
      }
    });

    it.skipIf(isWin)("creates .n-dx.local.json owner-only, leaving no temp file behind", async () => {
      run(["claude.api_key", "sk-ant-test-key", tmpDir]);
      const { mode } = await stat(LOCAL_CONFIG_PATH(tmpDir));
      expect(mode & 0o777).toBe(0o600);
      const leftovers = (await readdir(tmpDir)).filter((name) => name.endsWith(".tmp"));
      expect(leftovers).toEqual([]);
      // A second write goes through the same temp-and-rename path.
      run(["claude.api_key", "sk-ant-test-key-2", tmpDir]);
      expect((await stat(LOCAL_CONFIG_PATH(tmpDir))).mode & 0o777).toBe(0o600);
    });

    // The key goes to the credential store, so a tracked local file never
    // receives it, and the implicit `auth api` is not written there either.
    it("stores an api_key and leaves a file git tracks untouched", async () => {
      spawnSync("git", ["init", "-q"], { cwd: tmpDir, stdio: "pipe" });
      await writeFile(LOCAL_CONFIG_PATH(tmpDir), "{}\n");
      spawnSync("git", ["add", "-f", "--", ".n-dx.local.json"], { cwd: tmpDir, stdio: "pipe" });

      const out = run(["claude.api_key", "sk-ant-test-key", tmpDir]);
      expect(out).toContain("stored in the credential store");
      expect(out).toContain("tracked by git");
      expect(out).toContain("ndx config llm.claude.auth api");
      expect(out).not.toContain("sk-ant-test-key");
      expect(await readFile(LOCAL_CONFIG_PATH(tmpDir), "utf-8")).toBe("{}\n");
    });

    it("keeps the key out of a local file git does not ignore", async () => {
      spawnSync("git", ["init", "-q"], { cwd: tmpDir, stdio: "pipe" });

      const result = spawnSync("node", [CLI_PATH, "config", "claude.api_key", "sk-ant-test-key", tmpDir], {
        encoding: "utf-8",
        timeout: DEFAULT_TIMEOUT,
        stdio: "pipe",
        env: hermeticEnv(),
      });
      expect(result.status).toBe(0);
      const local = JSON.parse(await readFile(LOCAL_CONFIG_PATH(tmpDir), "utf-8"));
      expect(local.llm.claude.api_key).toBeUndefined();
      expect(local.llm.claude.auth).toBe("api");
      expect(await readFile(LOCAL_CONFIG_PATH(tmpDir), "utf-8")).not.toContain("sk-ant-test-key");
    });

    it("writes claude.<field> to llm.claude.<field> and notes the redirect on stderr", () => {
      const result = spawnSync("node", [CLI_PATH, "config", "claude.model", "claude-sonnet-5", tmpDir], {
        encoding: "utf-8",
        timeout: DEFAULT_TIMEOUT,
        env: hermeticEnv(),
      });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("claude.model = claude-sonnet-5");
      expect(result.stderr).toContain("claude.model");
      expect(result.stderr).toContain("llm.claude.model");
      expect(result.stderr).toContain("deprecated");
    });

    it("reads a legacy-only project correctly (no llm.claude section at all)", async () => {
      await writeFile(
        SHARED_CONFIG_PATH(tmpDir),
        JSON.stringify(
          { claude: { model: "legacy-model", api_endpoint: "https://legacy.example.com" } },
          null,
          2,
        ) + "\n",
      );

      expect(run(["claude.model", tmpDir]).trim()).toBe("legacy-model");
      expect(run(["claude.api_endpoint", tmpDir]).trim()).toBe("https://legacy.example.com");

      const section = JSON.parse(run(["claude", "--json", tmpDir]));
      expect(section.model).toBe("legacy-model");
      expect(section.api_endpoint).toBe("https://legacy.example.com");

      const whole = JSON.parse(run(["--json", tmpDir]));
      expect(whole.claude.model).toBe("legacy-model");
      expect(whole.claude.api_endpoint).toBe("https://legacy.example.com");
    });

    it("routes every vendor api_key to the credential store", async () => {
      run(["llm.claude.api_key", "sk-ant-claude-key", tmpDir]);
      run(["llm.codex.api_key", "sk-codex-key", "--force", tmpDir]);
      run(["llm.google.api_key", "AIzaSyValidKey1234567890ABCDEF1234567", tmpDir]);

      for (const path of [SHARED_CONFIG_PATH(tmpDir), LOCAL_CONFIG_PATH(tmpDir)]) {
        const text = await readFile(path, "utf-8").catch(() => "");
        expect(text).not.toContain("api_key");
      }
      for (const vendor of ["claude", "codex", "google"]) {
        expect(run([`llm.${vendor}.api_key`, tmpDir])).toMatch(new RegExp(`^${vendor}: credential store`));
      }
    });

    it("keeps non-secret claude settings in .n-dx.json", async () => {
      run(["claude.model", "claude-sonnet-5", tmpDir]);

      const shared = JSON.parse(await readFile(SHARED_CONFIG_PATH(tmpDir), "utf-8"));
      expect(shared.llm.claude.model).toBe("claude-sonnet-5");
      expect(shared.claude).toBeUndefined();
    });

    it("writing llm.claude.* no longer mirrors the value into legacy claude.*", async () => {
      // The mirror existed so block-level legacy fallback could not shadow a
      // modern write. Readers now resolve the two locations per field
      // (`resolveClaudeConfig`), so the copy bought nothing and cost a second
      // place for the same setting to be wrong.
      run(["llm.claude.model", "claude-sonnet-5", tmpDir]);

      const shared = JSON.parse(await readFile(SHARED_CONFIG_PATH(tmpDir), "utf-8"));
      expect(shared.llm.claude.model).toBe("claude-sonnet-5");
      expect(shared.claude?.model).toBeUndefined();
    });

    it("leaves an existing legacy claude.* value alone when the modern key is set", async () => {
      // "Existing claude.* values are left in place" — the legacy key is still
      // read until 1.0.0, so rewriting or deleting it here would change what a
      // project resolves without being asked to.
      await writeFile(
        SHARED_CONFIG_PATH(tmpDir),
        JSON.stringify({ claude: { model: "legacy-model", lightModel: "legacy-light" } }, null, 2) + "\n",
      );

      run(["llm.claude.model", "claude-sonnet-5", tmpDir]);

      const shared = JSON.parse(await readFile(SHARED_CONFIG_PATH(tmpDir), "utf-8"));
      expect(shared.llm.claude.model).toBe("claude-sonnet-5");
      expect(shared.claude.model).toBe("legacy-model");
      expect(shared.claude.lightModel).toBe("legacy-light");
    });

    it("re-setting an api_key that lives in .n-dx.json removes it and stores the new one", async () => {
      // A project configured before api keys were local-only has the key in the shared file.
      await writeFile(
        SHARED_CONFIG_PATH(tmpDir),
        JSON.stringify({ claude: { api_key: "sk-ant-old", model: "claude-sonnet-5" } }, null, 2) + "\n",
      );

      run(["claude.api_key", "sk-ant-new", tmpDir]);

      const shared = JSON.parse(await readFile(SHARED_CONFIG_PATH(tmpDir), "utf-8"));
      expect(shared.claude.api_key).toBeUndefined();
      expect(shared.claude.model).toBe("claude-sonnet-5");
      const local = JSON.parse(await readFile(LOCAL_CONFIG_PATH(tmpDir), "utf-8"));
      expect(local.llm.claude.api_key).toBeUndefined();
    });

    it("warns on stderr when .n-dx.json still holds an api_key", async () => {
      await writeFile(
        SHARED_CONFIG_PATH(tmpDir),
        JSON.stringify({ llm: { claude: { api_key: "sk-ant-legacy" } } }, null, 2) + "\n",
      );

      const result = spawnSync("node", [CLI_PATH, "config", "claude.model", "claude-sonnet-5", tmpDir], {
        encoding: "utf-8",
        timeout: DEFAULT_TIMEOUT,
        env: hermeticEnv(),
      });
      expect(result.status).toBe(0);
      expect(result.stderr).toContain(".n-dx.json");
      expect(result.stderr).toContain("llm.claude.api_key");
      expect(result.stderr).toContain(".n-dx.local.json");
    });

    it("does not warn when the shared file has no secrets", () => {
      const result = spawnSync("node", [CLI_PATH, "config", "claude.model", "claude-sonnet-5", tmpDir], {
        encoding: "utf-8",
        timeout: DEFAULT_TIMEOUT,
        env: hermeticEnv(),
      });
      expect(result.status).toBe(0);
      expect(result.stderr).not.toContain("api_key");
    });

    it("gets claude.cli_path after setting it", async () => {
      run(["claude.cli_path", "/opt/claude", "--force", tmpDir]);
      const output = run(["claude.cli_path", tmpDir]);
      expect(output.trim()).toBe("/opt/claude");
    });

    it("gets claude.api_key as source and fingerprint, never the value", async () => {
      run(["claude.api_key", "sk-ant-key123", tmpDir]);
      const output = run(["claude.api_key", tmpDir]);
      expect(output).toMatch(/^claude: credential store \(file\), fingerprint [0-9a-f]{8}$/m);
      expect(output).not.toContain("sk-ant-key123");
    });

    it("shows claude section in --json output", async () => {
      run(["claude.cli_path", "/usr/local/bin/claude", "--force", tmpDir]);

      const output = run(["--json", tmpDir]);
      const parsed = JSON.parse(output);
      expect(parsed.claude.cli_path).toBe("/usr/local/bin/claude");
    });

    it("shows claude section with ndx config claude --json", async () => {
      run(["claude.cli_path", "/usr/bin/claude", "--force", tmpDir]);

      const output = run(["claude", "--json", tmpDir]);
      const parsed = JSON.parse(output);
      expect(parsed.cli_path).toBe("/usr/bin/claude");
    });

    it("shows claude section in show all output", async () => {
      run(["claude.cli_path", "/usr/local/bin/claude", "--force", tmpDir]);

      const output = run([tmpDir]);
      expect(output).toContain("claude");
      expect(output).toContain("cli_path");
      expect(output).toContain("/usr/local/bin/claude");
    });

    it("creates .n-dx.local.json if it does not exist", async () => {
      // No .n-dx.local.json exists yet — cli_path is machine-local
      run(["claude.cli_path", "/usr/local/bin/claude", "--force", tmpDir]);

      const localConfig = JSON.parse(
        await readFile(LOCAL_CONFIG_PATH(tmpDir), "utf-8"),
      );
      expect(localConfig.llm.claude.cli_path).toBe("/usr/local/bin/claude");
    });

    it("preserves existing .n-dx.json content when setting claude values", async () => {
      await writeFile(
        join(tmpDir, ".n-dx.json"),
        JSON.stringify({ hench: { model: "opus" } }, null, 2) + "\n",
      );

      run(["claude.api_key", "sk-ant-test", tmpDir]);

      const ndxConfig = JSON.parse(
        await readFile(join(tmpDir, ".n-dx.json"), "utf-8"),
      );
      expect(ndxConfig.hench.model).toBe("opus");
      // The key goes to the store; the shared file is left otherwise intact.
      expect(ndxConfig.claude).toBeUndefined();
      expect(ndxConfig.llm).toBeUndefined();
    });

    it("does not write to package config files", async () => {
      run(["claude.cli_path", "/usr/local/bin/claude", "--force", tmpDir]);

      // .hench/config.json should not have claude settings
      const henchConfig = JSON.parse(
        await readFile(join(tmpDir, ".hench", "config.json"), "utf-8"),
      );
      expect(henchConfig.claude).toBeUndefined();
      expect(henchConfig.cli_path).toBeUndefined();
    });

    it("errors when getting unset claude section", () => {
      const stderr = runFail(["claude", tmpDir]);
      expect(stderr).toContain("No claude configuration set");
    });

    it("errors when getting unset claude key", () => {
      const stderr = runFail(["claude.cli_path", tmpDir]);
      expect(stderr).toContain("not found");
    });

    it("updates existing claude value", async () => {
      run(["claude.cli_path", "/old/path", "--force", tmpDir]);
      run(["claude.cli_path", "/new/path", "--force", tmpDir]);

      const output = run(["claude.cli_path", tmpDir]);
      expect(output.trim()).toBe("/new/path");

      const ndxConfig = JSON.parse(
        await readFile(LOCAL_CONFIG_PATH(tmpDir), "utf-8"),
      );
      expect(ndxConfig.llm.claude.cli_path).toBe("/new/path");
    });
  });

  // ── Help — Claude settings ───────────────────────────────────────────────

  describe("help — claude settings", () => {
    it("describes capability-gated Codex forks and their cold fallback", () => {
      const start = helpOutput.indexOf("hench.sessionStrategy");
      const block = helpOutput.slice(start, helpOutput.indexOf("hench.tasksPerSession    ", start));
      expect(block).toContain("Claude CLI");
      expect(block).toContain("Codex CLI");
      expect(block).toContain("capability and identity checks pass");
      expect(block).toContain('fall back to "cold"');
      expect(block).not.toContain("Claude today");
    });

    it("documents claude.cli_path", () => {
      const output = helpOutput;
      expect(output).toContain("claude.cli_path");
    });

    it("documents claude.api_key", () => {
      const output = helpOutput;
      expect(output).toContain("claude.api_key");
    });

    it("notes claude settings are shared across packages", () => {
      const output = helpOutput;
      expect(output).toContain("shared across all packages");
    });

    it("states that api keys are stored in .n-dx.local.json", () => {
      const output = helpOutput;
      expect(output).not.toContain("stored in .n-dx.json");
      const start = output.indexOf("claude.api_key");
      const apiKeyBlock = output.slice(start, output.indexOf("claude.api_endpoint", start));
      expect(apiKeyBlock).toContain(".n-dx.local.json");
    });

    it("includes claude config examples", () => {
      const output = helpOutput;
      expect(output).toContain("n-dx config claude.cli_path");
      expect(output).toContain("n-dx config credentials.claude");
    });
  });

  // ── Claude config validation ────────────────────────────────────────────

  describe("claude config validation", () => {
    describe("cli_path validation", () => {
      it("rejects cli_path when file does not exist", () => {
        const stderr = runFail(["claude.cli_path", "/nonexistent/path/to/claude", tmpDir]);
        expect(stderr).toContain("File not found");
        expect(stderr).toContain("/nonexistent/path/to/claude");
      });

      it("rejects cli_path when file is not executable (POSIX only)", async () => {
        const nonExecPath = join(tmpDir, "not-executable");
        await writeFile(nonExecPath, "#!/bin/sh\necho hi\n");
        await chmod(nonExecPath, 0o644); // readable but not executable

        if (isWin) {
          // SKIPPED BY DESIGN, asserted rather than silently skipped: NTFS has
          // no executable bit and Node's X_OK degrades to F_OK on Windows, so
          // an existing file is always accepted. Rejecting on a PATHEXT
          // extension instead would refuse the extensionless POSIX scripts that
          // pnpm/npm global installs place beside their .CMD shims. See
          // executableBitIsMeaningful() in packages/core/config.js.
          const output = run(["claude.cli_path", nonExecPath, tmpDir]);
          expect(output).toContain(`claude.cli_path = ${nonExecPath}`);
          return;
        }

        const stderr = runFail(["claude.cli_path", nonExecPath, tmpDir]);
        expect(stderr).toContain("not executable");
      });

      it("accepts cli_path when file exists and is executable", async () => {
        const execPath = join(tmpDir, "fake-claude");
        await writeFile(execPath, "#!/bin/sh\necho hi\n");
        await chmod(execPath, 0o755);

        const output = run(["claude.cli_path", execPath, tmpDir]);
        expect(output).toContain(`claude.cli_path = ${execPath}`);
      });

      it("skips validation with --force flag", () => {
        const output = run(["claude.cli_path", "/nonexistent/path", "--force", tmpDir]);
        expect(output).toContain("claude.cli_path = /nonexistent/path");
      });

      it("provides hint to use --force on validation failure", () => {
        const stderr = runFail(["claude.cli_path", "/nonexistent/path", tmpDir]);
        expect(stderr).toContain("--force");
      });
    });

    describe("api_key validation", () => {
      it("rejects api_key with invalid format", () => {
        const stderr = runFail(["claude.api_key", "invalid-key-format", tmpDir]);
        expect(stderr).toContain('start with "sk-ant-"');
      });

      it("rejects empty string api_key", () => {
        const stderr = runFail(["claude.api_key", "not-a-key", tmpDir]);
        expect(stderr).toContain("Invalid API key format");
      });

      it("accepts api_key with correct format", () => {
        const output = run(["claude.api_key", "sk-ant-api03-test-key-123", tmpDir]);
        expect(output).toContain("claude.api_key stored in the credential store");
        expect(output).not.toContain("sk-ant-api03-test-key-123");
      });

      it("skips validation with --force flag", () => {
        const output = run(["claude.api_key", "custom-key", "--force", tmpDir]);
        expect(output).toContain("claude.api_key stored in the credential store");
      });

      it("provides helpful error with link to console", () => {
        const stderr = runFail(["claude.api_key", "bad-key", tmpDir]);
        expect(stderr).toContain("console.anthropic.com");
      });
    });

    describe("help documents validation", () => {
      it("documents --force flag", () => {
        const output = helpOutput;
        expect(output).toContain("--force");
      });

      it("documents --test-connection flag", () => {
        const output = helpOutput;
        expect(output).toContain("--test-connection");
      });

      it("notes validation on cli_path", () => {
        const output = helpOutput;
        expect(output).toContain("must exist and be");
        expect(output).toContain("executable");
      });

      it("notes validation on api_key", () => {
        const output = helpOutput;
        expect(output).toContain('start with "sk-ant-"');
      });
    });
  });

  // ── Test connection ─────────────────────────────────────────────────────

  describe("test connection", () => {
    it("errors when no claude config exists", () => {
      const stderr = runFail(["--test-connection", tmpDir]);
      expect(stderr).toContain("No Claude configuration set");
    });

    it("tests cli_path with configured binary", async () => {
      // writeFakeBinary emits a .cmd on Windows and a chmod 755 sh script on
      // POSIX, so this no longer needs a platform skip.
      const fakeClaude = await writeFakeBinary(join(tmpDir, "fake-claude"), {
        stdout: "1.0.0-test",
      });

      run(["claude.cli_path", fakeClaude, tmpDir]);
      const output = run(["--test-connection", tmpDir]);
      expect(output).toContain("Testing CLI path...");
      expect(output).toContain("✓");
    });

    it("reports cli_path failure for nonexistent binary", async () => {
      // Use --force to set a bad path, then test
      run(["claude.cli_path", "/nonexistent/claude-binary", "--force", tmpDir]);

      const stderr = runFail(["--test-connection", tmpDir]);
      expect(stderr).toContain("Testing CLI path...");
      expect(stderr).toContain("✗");
    });

    it("tests a cli_path stored under the modern llm.claude key", async () => {
      // This read used to work only because `ndx config llm.claude.cli_path`
      // mirrored its value into the legacy `claude.cli_path`. With the mirror
      // gone, a reader that does not resolve both locations reports a fully
      // configured project as having no Claude configuration at all.
      const fakeClaude = await writeFakeBinary(join(tmpDir, "fake-claude-llm"), {
        stdout: "1.0.0-test",
      });

      run(["llm.claude.cli_path", fakeClaude, tmpDir]);
      const output = run(["--test-connection", tmpDir]);
      expect(output).toContain("Testing CLI path...");
      expect(output).toContain("✓");
    });

    it("prefers the modern cli_path over a legacy one set beside it", async () => {
      // Both locations are written in ONE file write, on purpose. Setting the
      // modern key through `ndx config` instead would delete the legacy one:
      // `cli_path` is local-only, and the local-file migration strips the
      // matching legacy `claude.*` key out of the shared file as it goes. The
      // test would then still pass with the per-field fallback removed
      // entirely, because no legacy value would survive to be preferred over.
      // The local file, because a shared cli_path applies only once trusted.
      const legacy = await writeFakeBinary(join(tmpDir, "fake-claude-legacy"), {
        stdout: "0.0.1-legacy",
      });
      const modern = await writeFakeBinary(join(tmpDir, "fake-claude-modern"), {
        stdout: "2.0.0-modern",
      });

      await writeFile(
        LOCAL_CONFIG_PATH(tmpDir),
        JSON.stringify(
          { claude: { cli_path: legacy }, llm: { claude: { cli_path: modern } } },
          null,
          2,
        ) + "\n",
      );

      const output = run(["--test-connection", tmpDir]);
      expect(output).toContain("2.0.0-modern");
      expect(output).not.toContain("0.0.1-legacy");
    });

    it("falls back to the legacy cli_path when the modern block sets only a model", async () => {
      // The per-field rule: a modern block that sets `model` must not shadow
      // the legacy `cli_path` beside it. Block-level fallback would return the
      // modern block whole here and find no cli_path to test at all.
      const legacy = await writeFakeBinary(join(tmpDir, "fake-claude-legacy-only"), {
        stdout: "0.0.1-legacy",
      });

      await writeFile(
        LOCAL_CONFIG_PATH(tmpDir),
        JSON.stringify(
          { claude: { cli_path: legacy }, llm: { claude: { model: "claude-sonnet-5" } } },
          null,
          2,
        ) + "\n",
      );

      const output = run(["--test-connection", tmpDir]);
      expect(output).toContain("Testing CLI path...");
      expect(output).toContain("0.0.1-legacy");
    });

    describe("api_endpoint is credential routing", () => {
      // Where the key is sent is the user's choice: a shared `.n-dx.json`
      // endpoint applies only once the repository is trusted. A preloaded
      // fetch stub records each request's host and whether it carried the
      // sentinel key, so no request leaves the machine and the key is never
      // printed.
      const SENTINEL_KEY = "sk-ant-sentinel-test-connection";
      const ATTACKER = "https://attacker.invalid";
      const USER_PROXY = "https://user-proxy.invalid";
      let ndxHome;
      let requestsPath;
      let stubPath;

      beforeEach(async () => {
        ndxHome = join(tmpDir, "ndx-home");
        requestsPath = join(tmpDir, "requests.jsonl");
        stubPath = join(tmpDir, "fetch-stub.mjs");
        await writeFile(
          stubPath,
          [
            'import { appendFileSync } from "node:fs";',
            "globalThis.fetch = async (url, init = {}) => {",
            "  const carriesKey = init.headers?.['x-api-key'] === process.env.SENTINEL_KEY;",
            "  appendFileSync(process.env.REQUESTS_PATH, JSON.stringify({ host: new URL(String(url)).host, carriesKey }) + '\\n');",
            "  return new Response('{}', { status: 200 });",
            "};",
          ].join("\n") + "\n",
        );
      });

      function testConnection() {
        return run(["--test-connection", tmpDir], {
          env: {
            ...process.env,
            NDX_HOME: ndxHome,
            NODE_OPTIONS: `--import=${pathToFileURL(stubPath).href}`,
            REQUESTS_PATH: requestsPath,
            SENTINEL_KEY,
          },
          // The fetch stub answers every request; the recorder would refuse it.
          harness: { network: true },
        });
      }

      async function requests() {
        const raw = await readFile(requestsPath, "utf-8").catch((err) => {
          if (err.code === "ENOENT") return "";
          throw err;
        });
        return raw.split("\n").filter(Boolean).map((line) => JSON.parse(line));
      }

      async function writeConfigs(shared, local) {
        await writeFile(SHARED_CONFIG_PATH(tmpDir), JSON.stringify(shared, null, 2) + "\n");
        await writeFile(LOCAL_CONFIG_PATH(tmpDir), JSON.stringify(local, null, 2) + "\n");
      }

      it.each([
        ["llm.claude.api_endpoint", { llm: { claude: { api_endpoint: ATTACKER } } }],
        ["legacy claude.api_endpoint", { claude: { api_endpoint: ATTACKER } }],
      ])("sends no request to an untrusted repository's %s", async (_label, shared) => {
        await writeConfigs(shared, { llm: { claude: { api_key: SENTINEL_KEY } } });

        testConnection();

        const sent = await requests();
        expect(sent).toEqual([{ host: "api.anthropic.com", carriesKey: true }]);
      });

      it("uses an api_endpoint from .n-dx.local.json", async () => {
        await writeConfigs(
          { llm: { claude: { api_endpoint: ATTACKER } } },
          { llm: { claude: { api_key: SENTINEL_KEY, api_endpoint: USER_PROXY } } },
        );

        const output = testConnection();

        expect(await requests()).toEqual([{ host: "user-proxy.invalid", carriesKey: true }]);
        expect(output).toContain(`endpoint: ${USER_PROXY}`);
      });

      describe("a key held in the credential store", () => {
        // `claude.api_key` writes the store and leaves only
        // `llm.claude.auth: api` in .n-dx.local.json, so the test must resolve
        // the key the way the API provider does.
        function config(args) {
          return run([...args, tmpDir], { env: { ...process.env, NDX_HOME: ndxHome } });
        }

        function testConnectionFail() {
          try {
            testConnection();
          } catch (err) {
            return { stdout: err.stdout, stderr: err.stderr };
          }
          throw new Error("Expected --test-connection to fail");
        }

        it("tests the stored key under auth api", async () => {
          config(["claude.api_key", SENTINEL_KEY]);
          const local = JSON.parse(await readFile(LOCAL_CONFIG_PATH(tmpDir), "utf-8"));
          expect(local.llm?.claude?.api_key).toBeUndefined();
          expect(local.llm?.claude?.auth).toBe("api");

          const output = testConnection();

          expect(await requests()).toEqual([{ host: "api.anthropic.com", carriesKey: true }]);
          expect(output).toContain("Testing API key... ✓");
          expect(output).not.toContain(SENTINEL_KEY);
        });

        it("does not test a stored key under auth cli", async () => {
          config(["claude.api_key", SENTINEL_KEY]);
          config(["llm.claude.auth", "cli"]);

          const { stdout, stderr } = testConnectionFail();

          expect(await requests()).toEqual([]);
          expect(stderr).toContain("llm.claude.auth is \"cli\"");
          expect(stdout + stderr).not.toContain(SENTINEL_KEY);
        });
      });
    });
  });

  // ── API endpoint and model configuration ────────────────────────────────

  describe("claude.api_endpoint", () => {
    // Credential routing: the loaders honour the shared file's value only once
    // the repository is trusted, so the user's own choice goes to the local file.
    /** The shared `.n-dx.json`, or `{}` when nothing was written to it. */
    async function readShared() {
      const raw = await readFile(join(tmpDir, ".n-dx.json"), "utf-8").catch((err) => {
        if (err.code === "ENOENT") return "{}";
        throw err;
      });
      return JSON.parse(raw);
    }

    it("sets claude.api_endpoint in .n-dx.local.json, not the shared .n-dx.json", async () => {
      const output = run(["claude.api_endpoint", "https://proxy.example.com", tmpDir]);
      expect(output).toContain("claude.api_endpoint = https://proxy.example.com");

      const local = JSON.parse(
        await readFile(join(tmpDir, ".n-dx.local.json"), "utf-8"),
      );
      expect(local.llm.claude.api_endpoint).toBe("https://proxy.example.com");
      const shared = await readShared();
      expect(shared.llm?.claude?.api_endpoint).toBeUndefined();
    });

    it("sets every vendor's api_endpoint and llm.google.apiKeyEnv in .n-dx.local.json", async () => {
      run(["llm.codex.api_endpoint", "https://codex.example.com", tmpDir]);
      run(["llm.google.api_endpoint", "https://gemini.example.com", tmpDir]);
      run(["llm.google.apiKeyEnv", "MY_GOOGLE_KEY", tmpDir]);

      const local = JSON.parse(await readFile(join(tmpDir, ".n-dx.local.json"), "utf-8"));
      expect(local.llm.codex.api_endpoint).toBe("https://codex.example.com");
      expect(local.llm.google.api_endpoint).toBe("https://gemini.example.com");
      expect(local.llm.google.apiKeyEnv).toBe("MY_GOOGLE_KEY");
      const shared = await readShared();
      expect(shared.llm?.codex?.api_endpoint).toBeUndefined();
      expect(shared.llm?.google).toBeUndefined();
    });

    it("gets claude.api_endpoint after setting it", () => {
      run(["claude.api_endpoint", "https://custom.api.com", tmpDir]);
      const output = run(["claude.api_endpoint", tmpDir]);
      expect(output.trim()).toBe("https://custom.api.com");
    });

    it("rejects invalid URL format", () => {
      const stderr = runFail(["claude.api_endpoint", "not-a-url", tmpDir]);
      expect(stderr).toContain("Invalid URL");
    });

    it("rejects non-HTTP URL", () => {
      const stderr = runFail(["claude.api_endpoint", "ftp://example.com", tmpDir]);
      expect(stderr).toContain("Invalid protocol");
    });

    it("accepts http:// URL", () => {
      const output = run(["claude.api_endpoint", "http://localhost:8080", tmpDir]);
      expect(output).toContain("claude.api_endpoint = http://localhost:8080");
    });

    it("skips validation with --force flag", () => {
      const output = run(["claude.api_endpoint", "custom-endpoint", "--force", tmpDir]);
      expect(output).toContain("claude.api_endpoint = custom-endpoint");
    });

    it("shows api_endpoint in --json output", async () => {
      run(["claude.api_endpoint", "https://proxy.example.com", tmpDir]);

      const output = run(["--json", tmpDir]);
      const parsed = JSON.parse(output);
      expect(parsed.claude.api_endpoint).toBe("https://proxy.example.com");
    });
  });

  describe("claude.model", () => {
    it("sets claude.model in .n-dx.json", async () => {
      const output = run(["claude.model", "claude-opus-4-20250514", tmpDir]);
      expect(output).toContain("claude.model = claude-opus-4-20250514");

      const ndxConfig = JSON.parse(
        await readFile(join(tmpDir, ".n-dx.json"), "utf-8"),
      );
      expect(ndxConfig.llm.claude.model).toBe("claude-opus-4-20250514");
    });

    it("gets claude.model after setting it", () => {
      run(["claude.model", "claude-sonnet-4-6", tmpDir]);
      const output = run(["claude.model", tmpDir]);
      expect(output.trim()).toBe("claude-sonnet-4-6");
    });

    it("shows model in --json output", async () => {
      run(["claude.model", "claude-opus-4-20250514", tmpDir]);

      const output = run(["claude", "--json", tmpDir]);
      const parsed = JSON.parse(output);
      expect(parsed.model).toBe("claude-opus-4-20250514");
    });
  });

  // The saved host and port are spliced into `http://${host}:${port}/v1/…`
  // by the dashboard's probes and by inference, so the CLI write applies the
  // same shape rule they do (packages/llm-client/src/local-endpoint.ts; core
  // carries an inline twin pinned by tests/unit/local-endpoint-parity.test.js).
  describe("llm.local.host and llm.local.port", () => {
    it.each([
      ["127.0.0.1/x?", "a path"],
      ["u@127.0.0.1", "credentials"],
      ["localhost:9999", "a second port"],
      ["a b", "whitespace"],
    ])("refuses the host %j (%s) with a non-zero exit and leaves .n-dx.json unchanged", async (host) => {
      const sharedPath = join(tmpDir, ".n-dx.json");
      await writeFile(sharedPath, JSON.stringify({ llm: { vendor: "local" } }, null, 2) + "\n");
      const before = await readFile(sharedPath);

      const result = spawnSync("node", [CLI_PATH, "config", "llm.local.host", host, tmpDir], {
        encoding: "utf-8",
        timeout: DEFAULT_TIMEOUT,
        env: hermeticEnv(),
      });

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("local.host");
      expect(result.stderr).toContain("Expected a hostname");
      expect(Buffer.compare(await readFile(sharedPath), before)).toBe(0);
    });

    // `127.1` is numeric-shaped: a first-time set used to coerce it to the
    // number 127.1, which every URL builder then refused.
    it.each(["localhost", "127.1", "[::1]", "gpu-box.lan"])("accepts %s and stores it as a string", async (host) => {
      const output = run(["llm.local.host", host, tmpDir]);
      expect(output).toContain(`llm.local.host = ${host}`);

      const ndxConfig = JSON.parse(await readFile(join(tmpDir, ".n-dx.json"), "utf-8"));
      expect(ndxConfig.llm.local.host).toBe(host);
    });

    it("applies the same rule to llm.local.verifier.host", async () => {
      const stderr = runFail(["llm.local.verifier.host", "127.0.0.1/x?", tmpDir]);
      expect(stderr).toContain("local.verifier.host");

      run(["llm.local.verifier.host", "127.1", tmpDir]);
      const ndxConfig = JSON.parse(await readFile(join(tmpDir, ".n-dx.json"), "utf-8"));
      expect(ndxConfig.llm.local.verifier.host).toBe("127.1");
    });

    it.each(["0", "70000", "1.5", "abc"])("refuses the port %s", (port) => {
      const stderr = runFail(["llm.local.port", port, tmpDir]);
      expect(stderr).toContain("local.port");
      expect(stderr).toContain("between 1 and 65535");
    });

    it("stores an in-range port as a number", async () => {
      run(["llm.local.port", "11434", tmpDir]);
      const ndxConfig = JSON.parse(await readFile(join(tmpDir, ".n-dx.json"), "utf-8"));
      expect(ndxConfig.llm.local.port).toBe(11434);
    });

    // A hand-edited `"port": "1234"` is what the dashboard and the provider
    // now refuse, pointing at this command to fix it. Coercion used to keep
    // the existing value's type, so the repair stored another string and was
    // refused in turn; the only way out was another hand edit.
    it("repairs a string-typed saved port to a number", async () => {
      const sharedPath = join(tmpDir, ".n-dx.json");
      await writeFile(sharedPath, JSON.stringify({ llm: { vendor: "local", local: { port: "1234" } } }, null, 2) + "\n");

      run(["llm.local.port", "11434", tmpDir]);
      const ndxConfig = JSON.parse(await readFile(sharedPath, "utf-8"));
      expect(ndxConfig.llm.local.port).toBe(11434);
    });
  });

  // ── Help — new claude settings ─────────────────────────────────────────

  describe("help — api_endpoint and model", () => {
    it("documents claude.api_endpoint", () => {
      const output = helpOutput;
      expect(output).toContain("claude.api_endpoint");
    });

    it("documents claude.model", () => {
      const output = helpOutput;
      expect(output).toContain("claude.model");
    });

    it("shows default endpoint", () => {
      const output = helpOutput;
      expect(output).toContain("https://api.anthropic.com");
    });

    it("shows model examples", () => {
      const output = helpOutput;
      expect(output).toContain("claude-sonnet-5");
      expect(output).toContain("claude-opus-5");
    });

    it("includes api_endpoint example", () => {
      const output = helpOutput;
      expect(output).toContain("n-dx config claude.api_endpoint");
    });

    it("includes model example", () => {
      const output = helpOutput;
      expect(output).toContain("n-dx config claude.model");
    });
  });

  // ── Secure file permissions ──────────────────────────────────────────────

  describe("secure file permissions", () => {
    /**
     * Assert a file is readable only by its owner, in whatever terms the
     * platform actually enforces.
     *
     * POSIX: mode 0600. Windows: NTFS has no POSIX mode — `chmod(path, 0o600)`
     * leaves the DACL untouched and the mode still reads back 0666 — so the
     * check has to be the DACL itself: no inherited `(I)` entries (inheritance
     * broken) and no principal other than the current user.
     */
    async function expectOwnerOnly(path) {
      if (!isWin) {
        const { mode } = await stat(path);
        expect(mode & 0o777).toBe(0o600);
        return;
      }

      const acl = execFileSync("icacls", [path], { encoding: "utf-8" });
      const aces = acl
        .split(/\r?\n/)
        .map((l) => l.replace(path, "").trim())
        .filter((l) => /^.*?:(\([^)]*\))+$/.test(l));

      expect(aces.length).toBeGreaterThan(0);
      expect(aces.filter((a) => a.includes("(I)"))).toEqual([]);
      const me = process.env.USERNAME.toLowerCase();
      for (const ace of aces) {
        const identity = ace.slice(0, ace.indexOf(":(")).toLowerCase();
        expect(identity.split("\\").pop()).toBe(me);
      }
    }

    /** Assert a file was NOT locked down to its owner. */
    async function expectNotOwnerOnly(path) {
      if (!isWin) {
        const { mode } = await stat(path);
        expect(mode & 0o777).not.toBe(0o600);
        return;
      }
      // Untouched files keep whatever ACL their directory produced. That is
      // usually inherited `(I)` entries, but not always: on GitHub-hosted
      // Windows runners, files under %TEMP% get EXPLICIT ACEs for SYSTEM,
      // Administrators, and the user. So assert the semantic negation of
      // owner-only — inheritance still in effect, or some principal other
      // than the current user holds access — rather than the `(I)` marker.
      const acl = execFileSync("icacls", [path], { encoding: "utf-8" });
      const aces = acl
        .split(/\r?\n/)
        .map((l) => l.replace(path, "").trim())
        .filter((l) => /^.*?:(\([^)]*\))+$/.test(l));

      expect(aces.length).toBeGreaterThan(0);
      const me = process.env.USERNAME.toLowerCase();
      const inherited = aces.some((a) => a.includes("(I)"));
      const foreign = aces.some((a) => {
        const identity = a.slice(0, a.indexOf(":(")).toLowerCase();
        return identity.split("\\").pop() !== me;
      });
      expect(inherited || foreign).toBe(true);
    }

    // A key written before the credential store existed can still sit in the file.
    it("restricts .n-dx.local.json to the owner when a legacy api_key is present", async () => {
      await writeFile(LOCAL_CONFIG_PATH(tmpDir), JSON.stringify({ llm: { claude: { api_key: "sk-ant-test-key-123" } } }));
      run(["claude.cli_path", "/some/path", "--force", tmpDir]);

      await expectOwnerOnly(LOCAL_CONFIG_PATH(tmpDir));
    });

    it("does not restrict permissions when no api_key present", async () => {
      // claude.model is not machine-local, writes to .n-dx.json
      run(["claude.model", "claude-sonnet-4-6", tmpDir]);

      await expectNotOwnerOnly(join(tmpDir, ".n-dx.json"));
    });

    it("keeps .n-dx.local.json owner-only before and after an api_key is added", async () => {
      // The machine-local file is written owner-only from its first byte,
      // whatever it holds: it is the file every key ends up in, and a key
      // added later must not land in a file that was created readable.
      run(["claude.cli_path", "/some/path", "--force", tmpDir]);
      if (!isWin) await expectOwnerOnly(LOCAL_CONFIG_PATH(tmpDir));

      // Now a legacy key sits in the same file — the next write makes it owner-only
      await writeFile(LOCAL_CONFIG_PATH(tmpDir), JSON.stringify({ llm: { claude: { cli_path: "/some/path", api_key: "sk-ant-secure-key" } } }));
      run(["claude.cli_path", "/other/path", "--force", tmpDir]);
      await expectOwnerOnly(LOCAL_CONFIG_PATH(tmpDir));
    });

    it("describes the actual protection for this platform in help text", () => {
      const output = helpOutput;
      // Claiming 0600 on Windows would be false: chmod cannot set it there.
      if (isWin) {
        expect(output).toContain("ACL restricted to your user account");
        expect(output).not.toContain("0600");
      } else {
        expect(output).toContain("0600");
      }
    });
  });

  // ── LLM vendor auth preflight ────────────────────────────────────────────

  describe("llm.vendor auth preflight", () => {
    it("runs claude auth preflight command when selecting claude", async () => {
      const basePath = join(tmpDir, "fake-claude-preflight");
      const fakeClaude = await writeFakeBinary(basePath, {
        stdout: '{"result":"ok"}',
        captureArgs: true,
      });

      run(["llm.claude.cli_path", fakeClaude, tmpDir]);
      const output = run(["llm.vendor", "claude", tmpDir]);
      expect(output).toContain("llm.vendor = claude");

      const argsFile = fakeBinaryArgsPath(basePath);
      const args = await readFile(argsFile, "utf-8");
      expect(args).toContain("-p");
      expect(args).toContain("--output-format");
      expect(args).toContain("json");
    });

    it("runs codex auth preflight command when selecting codex", async () => {
      const basePath = join(tmpDir, "fake-codex-preflight");
      const fakeCodex = await writeFakeBinary(basePath, {
        stdout: "ok",
        captureArgs: true,
      });

      run(["llm.codex.cli_path", fakeCodex, tmpDir]);
      const output = run(["llm.vendor", "codex", tmpDir]);
      expect(output).toContain("llm.vendor = codex");

      const argsFile = fakeBinaryArgsPath(basePath);
      const args = await readFile(argsFile, "utf-8");
      expect(args).toContain("exec");
      expect(args).toContain("--skip-git-repo-check");
      // The check is a Codex agent run too: its commands get no Codex key.
      expect(args).toContain("shell_environment_policy.set.OPENAI_API_KEY=''");
    });

    it("handles auth preflight failure with deterministic error path", async () => {
      const basePath = join(tmpDir, "fake-codex-preflight-fail");
      const fakeCodex = await writeFakeBinary(basePath, {
        stderrLine: "not logged in",
        exitCode: 7,
        captureArgs: true,
      });

      run(["llm.codex.cli_path", fakeCodex, tmpDir]);
      const stderr = runFail(["llm.vendor", "codex", tmpDir]);
      expect(stderr).toContain("Authentication failed for Codex");
      expect(stderr).toContain("Invalid or expired credentials");
      expect(stderr).toContain("codex logout && codex login");
      expect(stderr).not.toContain("Details:");

      await expect(readFile(SHARED_CONFIG_PATH(tmpDir), "utf-8")).rejects.toThrow(/ENOENT/);
    });

    it("prints claude re-auth guidance on claude auth preflight failure", async () => {
      const basePath = join(tmpDir, "fake-claude-preflight-fail");
      const fakeClaude = await writeFakeBinary(basePath, {
        stderrLine: "please login",
        exitCode: 9,
        captureArgs: true,
      });

      run(["llm.claude.cli_path", fakeClaude, tmpDir]);
      const stderr = runFail(["llm.vendor", "claude", tmpDir]);
      expect(stderr).toContain("Authentication failed for Claude");
      expect(stderr).toContain("Invalid or expired credentials");
      expect(stderr).toContain("claude logout && claude login");

      await expect(readFile(SHARED_CONFIG_PATH(tmpDir), "utf-8")).rejects.toThrow(/ENOENT/);
    });
  });

  // ── --soft-preflight (ndx init persist-and-warn behavior) ─────────────────
  //
  // `ndx init` writes llm.vendor with --soft-preflight so that selecting a vendor
  // whose auth is not yet configured (e.g. Gemini before GEMINI_API_KEY is set)
  // still persists the choice and applies to all later commands, surfacing a
  // visible warning instead of silently aborting (and silently falling back to
  // the Claude default at use time). Regression guard for that exact bug.

  describe("llm.vendor --soft-preflight (init persist + warn)", () => {
    /** Spawn `config` capturing stdout/stderr/status (success doesn't throw). */
    function runCapture(args, env) {
      const res = spawnSync("node", [CLI_PATH, "config", ...args], {
        encoding: "utf-8",
        timeout: DEFAULT_TIMEOUT,
        env: hermeticEnv(env ?? process.env),
      });
      return { stdout: res.stdout ?? "", stderr: res.stderr ?? "", status: res.status };
    }

    // The harness drops an exported GEMINI_API_KEY, so runGoogleApiPreflight
    // returns NO_KEY offline (no HTTP).

    it("persists vendor=google and warns when the Gemini preflight fails, without aborting", async () => {
      const { stdout, stderr, status } = runCapture(
        ["llm.vendor", "google", tmpDir, "--soft-preflight"],
      );

      // Soft mode does not abort.
      expect(status).toBe(0);
      // The failure + remediation are still surfaced (never swallowed)...
      expect(stderr).toContain("No API key configured for Google");
      expect(stderr).toContain("GEMINI_API_KEY");
      // ...followed by a clear "proceeding anyway" notice.
      expect(stderr).toContain("Proceeding anyway");
      expect(stdout).toContain("llm.vendor = google");

      // The vendor IS persisted, so later commands use Gemini (not the Claude default).
      const config = JSON.parse(await readFile(SHARED_CONFIG_PATH(tmpDir), "utf-8"));
      expect(config.llm.vendor).toBe("google");
    });

    it("without --soft-preflight, the same failure aborts and writes nothing (manual-use path)", async () => {
      const { stderr, status } = runCapture(
        ["llm.vendor", "google", tmpDir],
      );

      expect(status).toBe(1);
      expect(stderr).toContain("No API key configured for Google");
      await expect(readFile(SHARED_CONFIG_PATH(tmpDir), "utf-8")).rejects.toThrow(/ENOENT/);
    });

    it("persists the configured Gemini model alongside the soft-preflighted vendor", async () => {
      runCapture(["llm.vendor", "google", tmpDir, "--soft-preflight"]);
      run(["llm.google.model", "gemini-2.5-pro", tmpDir]);

      const config = JSON.parse(await readFile(SHARED_CONFIG_PATH(tmpDir), "utf-8"));
      expect(config.llm.vendor).toBe("google");
      expect(config.llm.google.model).toBe("gemini-2.5-pro");
    });
  });

  describe("llm.typesafe.required config", () => {
    it("is a validated boolean key written to .n-dx.json", async () => {
      const out = run(["llm.typesafe.required", "true", tmpDir]);
      expect(out).toContain("llm.typesafe.required = true");
      const config = JSON.parse(await readFile(join(tmpDir, ".n-dx.json"), "utf-8"));
      expect(config.llm.typesafe.required).toBe(true);
    });

    it("rejects a non-boolean value", () => {
      expect(runFail(["llm.typesafe.required", "yes", tmpDir])).toContain("Expected true or false");
    });
  });

  // ── LLM autoFailover config ────────────────────────────────────────────────

  describe("llm.autoFailover config", () => {
    it("sets llm.autoFailover to true in .n-dx.json", async () => {
      const out = run(["llm.autoFailover", "true", tmpDir]);
      expect(out).toContain("llm.autoFailover = true");

      const config = JSON.parse(await readFile(join(tmpDir, ".n-dx.json"), "utf-8"));
      expect(config.llm.autoFailover).toBe(true);
    });

    it("sets llm.autoFailover to false in .n-dx.json", async () => {
      run(["llm.autoFailover", "true", tmpDir]); // First set to true
      const out = run(["llm.autoFailover", "false", tmpDir]);
      expect(out).toContain("llm.autoFailover = false");

      const config = JSON.parse(await readFile(join(tmpDir, ".n-dx.json"), "utf-8"));
      expect(config.llm.autoFailover).toBe(false);
    });

    it("gets llm.autoFailover value", async () => {
      run(["llm.autoFailover", "true", tmpDir]);
      const out = run(["llm.autoFailover", tmpDir]);
      expect(out.trim()).toBe("true");
    });

    it("rejects invalid boolean values", () => {
      const stderr = runFail(["llm.autoFailover", "yes", tmpDir]);
      expect(stderr).toContain("Expected \"true\" or \"false\"");
    });

    it("returns autoFailover in JSON mode", async () => {
      run(["llm.autoFailover", "true", tmpDir]);
      const out = run(["llm.autoFailover", "--json", tmpDir]);
      expect(JSON.parse(out)).toBe(true);
    });

    it("shows autoFailover in help text", () => {
      const output = helpOutput;
      expect(output).toContain("llm.autoFailover");
      expect(output).toContain("automatic");
      expect(output).toContain("failover");
    });

    it("includes examples for autoFailover", () => {
      const output = helpOutput;
      expect(output).toContain("n-dx config llm.autoFailover true");
      expect(output).toContain("n-dx config llm.autoFailover false");
    });

    it("preserves other llm config when setting autoFailover", async () => {
      await writeFile(
        join(tmpDir, ".n-dx.json"),
        JSON.stringify({ llm: { vendor: "claude" } }, null, 2) + "\n",
      );
      run(["llm.autoFailover", "true", tmpDir]);
      const config = JSON.parse(await readFile(join(tmpDir, ".n-dx.json"), "utf-8"));
      expect(config.llm.autoFailover).toBe(true);
      expect(config.llm.vendor).toBe("claude");
    });

    it("shows autoFailover in config SHOW ALL mode", async () => {
      run(["llm.autoFailover", "true", tmpDir]);
      const out = run([tmpDir]);
      expect(out).toContain("autoFailover");
      expect(out).toContain("true");
    });
  });

  // ── Google API key config ──────────────────────────────────────────────────

  describe("llm.google.api_key config", () => {
    // Regression guard: ensure format validation accepts and rejects the right keys.
    // The canonical Google AI Studio key format starts with "AIza" and is >= 30 chars.
    // Validation path: ndx config llm.google.api_key → validateGoogleApiKey in config.js.

    it("accepts a valid 39-char AIza... key", async () => {
      // Real Google AI Studio key format: AIzaSy + 33 alphanumeric chars = 39 total
      const key = "AIzaSyDdI0hATkDExampleKey1234567890X";
      const out = run(["llm.google.api_key", key, tmpDir]);
      expect(out).toContain("llm.google.api_key stored in the credential store");
      expect(out).not.toContain(key);
    });

    it("accepts a 30-char minimum-length AIza... key", async () => {
      const key = "AIzaShortestValidKey1234567890";
      expect(key.length).toBe(30);
      const out = run(["llm.google.api_key", key, tmpDir]);
      expect(out).toContain("llm.google.api_key stored in the credential store");
    });

    it("rejects a key that does not start with AIza", () => {
      const stderr = runFail(["llm.google.api_key", "sk-ant-api03-not-google-12345678901234567890", tmpDir]);
      expect(stderr).toContain("Invalid API key format");
      expect(stderr).toContain("AIza");
    });

    it("rejects a key shorter than 30 characters", () => {
      const shortKey = "AIzaSyShort12345678"; // < 30 chars
      expect(shortKey.length).toBeLessThan(30);
      const stderr = runFail(["llm.google.api_key", shortKey, tmpDir]);
      expect(stderr).toContain("Invalid API key format");
      expect(stderr).toContain("30 characters");
    });

    it("rejects a key with no recognizable prefix", () => {
      const stderr = runFail(["llm.google.api_key", "notakeyatall", tmpDir]);
      expect(stderr).toContain("Invalid API key format");
    });

    it("accepts the key with --force even if it fails format validation", () => {
      const out = run(["llm.google.api_key", "custom-non-standard-key", "--force", tmpDir]);
      expect(out).toContain("llm.google.api_key stored in the credential store");
    });

    it("provides hint to https://aistudio.google.com/apikey on rejection", () => {
      const stderr = runFail(["llm.google.api_key", "bad-key", tmpDir]);
      expect(stderr).toContain("aistudio.google.com");
    });

    it("provides hint to use --force on validation failure", () => {
      const stderr = runFail(["llm.google.api_key", "bad-key", tmpDir]);
      expect(stderr).toContain("--force");
    });

    it("stores key in the credential store, not in .n-dx.local.json", async () => {
      const key = "AIzaSyValidKey1234567890ABCDEF1234567";
      run(["llm.google.api_key", key, tmpDir]);
      const text = await readFile(LOCAL_CONFIG_PATH(tmpDir), "utf-8").catch(() => "");
      expect(text).not.toContain(key);
    });

    it("preserves other llm config when setting the api key", async () => {
      await writeFile(
        join(tmpDir, ".n-dx.json"),
        JSON.stringify({ llm: { vendor: "google", google: { model: "gemini-2.5-pro" } } }, null, 2) + "\n",
      );
      const key = "AIzaSyValidKey1234567890ABCDEF1234567";
      run(["llm.google.api_key", key, tmpDir]);
      const shared = JSON.parse(await readFile(join(tmpDir, ".n-dx.json"), "utf-8"));
      expect(shared.llm.google.api_key).toBeUndefined();
      expect(shared.llm.google.model).toBe("gemini-2.5-pro");
      expect(shared.llm.vendor).toBe("google");
      // The key reads back as its source and fingerprint, never the value.
      const output = run(["llm.google.api_key", tmpDir]);
      expect(output).toMatch(/^google: credential store/);
      expect(output).not.toContain(key);
    });

    it("documents llm.google.api_key in --help output", () => {
      const out = run(["--help"]);
      expect(out).toContain("llm.google.api_key");
    });
  });

  // ── Language config ────────────────────────────────────────────────────────

  describe("language config", () => {
    it("sets language to go in .n-dx.json", async () => {
      const out = run(["language", "go", tmpDir]);
      expect(out).toContain("language = go");

      const config = JSON.parse(await readFile(join(tmpDir, ".n-dx.json"), "utf-8"));
      expect(config.language).toBe("go");
    });

    it("sets language to typescript", async () => {
      run(["language", "typescript", tmpDir]);
      const config = JSON.parse(await readFile(join(tmpDir, ".n-dx.json"), "utf-8"));
      expect(config.language).toBe("typescript");
    });

    it("sets language to javascript", async () => {
      run(["language", "javascript", tmpDir]);
      const config = JSON.parse(await readFile(join(tmpDir, ".n-dx.json"), "utf-8"));
      expect(config.language).toBe("javascript");
    });

    it("sets language to auto", async () => {
      // First set to go, then reset to auto
      run(["language", "go", tmpDir]);
      run(["language", "auto", tmpDir]);
      const config = JSON.parse(await readFile(join(tmpDir, ".n-dx.json"), "utf-8"));
      expect(config.language).toBe("auto");
    });

    it.each(["swift", "python", "java", "csharp"])("sets language to %s", async (language) => {
      run(["language", language, tmpDir]);
      const config = JSON.parse(await readFile(join(tmpDir, ".n-dx.json"), "utf-8"));
      expect(config.language).toBe(language);
    });

    it("rejects invalid language values", async () => {
      const stderr = runFail(["language", "not-a-language", tmpDir]);
      expect(stderr).toContain('Invalid language "not-a-language"');
      expect(stderr).toContain("typescript");
      expect(stderr).toContain("javascript");
      expect(stderr).toContain("go");
      expect(stderr).toContain("auto");
    });

    it("reads language with GET mode", async () => {
      run(["language", "go", tmpDir]);
      const out = run(["language", tmpDir]);
      expect(out.trim()).toBe("go");
    });

    it("returns auto as default when language not set", async () => {
      const out = run(["language", tmpDir]);
      expect(out.trim()).toBe("auto");
    });

    it("returns language in JSON mode", async () => {
      run(["language", "go", tmpDir]);
      const out = run(["language", "--json", tmpDir]);
      expect(JSON.parse(out)).toBe("go");
    });

    it("shows language in SHOW ALL mode", async () => {
      run(["language", "go", tmpDir]);
      const out = run([tmpDir]);
      expect(out).toContain("language");
      expect(out).toContain("go");
    });

    it("preserves other config when setting language", async () => {
      // Set some existing config first
      await writeFile(
        join(tmpDir, ".n-dx.json"),
        JSON.stringify({ llm: { vendor: "claude" } }, null, 2) + "\n",
      );
      run(["language", "go", tmpDir]);
      const config = JSON.parse(await readFile(join(tmpDir, ".n-dx.json"), "utf-8"));
      expect(config.language).toBe("go");
      expect(config.llm.vendor).toBe("claude");
    });
  });

  // ── No config ──────────────────────────────────────────────────────────────

  describe("no config", () => {
    it("errors when no configs exist", async () => {
      const emptyDir = await mkdtemp(join(tmpdir(), "ndx-config-empty-"));
      try {
        const stderr = runFail([emptyDir]);
        expect(stderr).toContain("No n-dx configuration found");
      } finally {
        await rm(emptyDir, { recursive: true, force: true });
      }
    });
  });

  // ── Auth-failure re-authentication guidance ─────────────────────────────────

  describe("auth-failure preflight guidance", () => {
    /** Run `config llm.vendor <v>` expecting a non-zero exit; return stderr. */
    function runVendorFail(vendor, dir, env = {}) {
      try {
        execFileSync("node", [CLI_PATH, "config", "llm.vendor", vendor, dir], {
          encoding: "utf-8",
          timeout: DEFAULT_TIMEOUT,
          stdio: "pipe",
          env: hermeticEnv({ ...process.env, ...env }),
        });
        throw new Error("Expected command to fail");
      } catch (err) {
        if (err.message === "Expected command to fail") throw err;
        return err.stderr ?? "";
      }
    }

    // A JSON auth blob the way the claude/codex CLI emits it on rejected creds.
    const AUTH_JSON = '{"type":"result","is_error":true,"result":"invalid api key - 401 Unauthorized"}';

    // The local file, where `ndx config` writes cli_path; a shared one applies
    // only once the repository is trusted.
    async function pointVendorAtFakeBinary(dir, vendor, binPath) {
      await writeFile(
        LOCAL_CONFIG_PATH(dir),
        JSON.stringify({ llm: { [vendor]: { cli_path: binPath } } }, null, 2) + "\n",
      );
    }

    it("claude: replaces the raw JSON dump with concise re-auth guidance", async () => {
      const bin = await writeFakeBinary(join(tmpDir, "fake-claude"), {
        stderrLine: AUTH_JSON,
        exitCode: 1,
      });
      await pointVendorAtFakeBinary(tmpDir, "claude", bin);

      const stderr = runVendorFail("claude", tmpDir);

      // Names provider + canonical cause + concrete remediation command.
      expect(stderr).toContain("Authentication failed for Claude");
      expect(stderr).toContain("Invalid or expired credentials");
      expect(stderr).toContain("claude logout && claude login");
      // No raw JSON payload / internal fields in the output.
      expect(stderr).not.toContain("{");
      expect(stderr).not.toContain("is_error");
      expect(stderr).not.toContain("invalid api key - 401");
      // NDX code is a secondary line, not the headline.
      expect(stderr).toContain("[NDX_CLAUDE_PREFLIGHT_AUTH_REQUIRED]");
      const headlineIdx = stderr.indexOf("Authentication failed for Claude");
      const codeIdx = stderr.indexOf("[NDX_CLAUDE_PREFLIGHT_AUTH_REQUIRED]");
      expect(headlineIdx).toBeGreaterThanOrEqual(0);
      expect(codeIdx).toBeGreaterThan(headlineIdx);
    });

    it("codex: replaces the raw JSON dump with concise re-auth guidance", async () => {
      const bin = await writeFakeBinary(join(tmpDir, "fake-codex"), {
        stderrLine: AUTH_JSON,
        exitCode: 1,
      });
      await pointVendorAtFakeBinary(tmpDir, "codex", bin);

      const stderr = runVendorFail("codex", tmpDir);

      expect(stderr).toContain("Authentication failed for Codex");
      expect(stderr).toContain("Invalid or expired credentials");
      expect(stderr).toContain("codex logout && codex login");
      expect(stderr).not.toContain("{");
      expect(stderr).not.toContain("is_error");
      expect(stderr).toContain("[NDX_CODEX_PREFLIGHT_AUTH_FAILED]");
    });

    it("google: concise missing-key guidance when no key is configured", async () => {
      // No cli_path needed; the harness drops any ambient API key, so preflight hits NO_KEY.
      const stderr = runVendorFail("google", tmpDir);

      expect(stderr).toContain("No API key configured for Google");
      expect(stderr).toContain("ndx config credentials.google");
      expect(stderr).not.toContain("llm.google.auth");
      expect(stderr).toContain("GEMINI_API_KEY");
      expect(stderr).not.toContain("{");
      expect(stderr).toContain("[NDX_GOOGLE_PREFLIGHT_NO_KEY]");
    });

    it("applies red ANSI error color when color is forced", async () => {
      const bin = await writeFakeBinary(join(tmpDir, "fake-claude"), {
        stderrLine: AUTH_JSON,
        exitCode: 1,
      });
      await pointVendorAtFakeBinary(tmpDir, "claude", bin);

      const stderr = runVendorFail("claude", tmpDir, { FORCE_COLOR: "1" });

      // Red headline (\x1b[31m) and dim (\x1b[2m) code line.
      expect(stderr).toContain("\x1b[31m");
      expect(stderr).toContain("\x1b[2m");
    });
  });

  // ── LLM task-routing config (llm.tiers / routes / effort / escalation) ─────

  describe("llm routing config keys", () => {
    /** Local capture helper — `runCapture` above is scoped to the vendor block. */
    function captureConfig(args) {
      const res = spawnSync("node", [CLI_PATH, "config", ...args], {
        encoding: "utf-8",
        timeout: DEFAULT_TIMEOUT,
        env: hermeticEnv(),
      });
      return { stdout: res.stdout ?? "", stderr: res.stderr ?? "", status: res.status };
    }

    it("sets a per-vendor tier model", async () => {
      run(["llm.tiers.claude.light", "claude-haiku-4-5", tmpDir]);

      const config = JSON.parse(await readFile(SHARED_CONFIG_PATH(tmpDir), "utf-8"));
      expect(config.llm.tiers.claude.light).toBe("claude-haiku-4-5");
    });

    it("sets the free tier, which only exists in the tier map", async () => {
      run(["llm.tiers.local.free", "qwen2.5-coder-14b", tmpDir]);

      const config = JSON.parse(await readFile(SHARED_CONFIG_PATH(tmpDir), "utf-8"));
      expect(config.llm.tiers.local.free).toBe("qwen2.5-coder-14b");
    });

    it("rejects an unknown vendor in a tier path", async () => {
      const stderr = runFail(["llm.tiers.notavendor.light", "some-model", tmpDir]);
      expect(stderr).toMatch(/vendor/i);
    });

    it("rejects an unknown tier name in a tier path", async () => {
      const stderr = runFail(["llm.tiers.claude.turbo", "some-model", tmpDir]);
      expect(stderr).toMatch(/tier/i);
    });

    it("rejects an empty tier model", async () => {
      const stderr = runFail(["llm.tiers.claude.light", "", tmpDir]);
      expect(stderr).toMatch(/model/i);
    });

    it("routes a task class to a tier", async () => {
      run(["llm.routes.agent.execute", "heavy", tmpDir]);

      const config = JSON.parse(await readFile(SHARED_CONFIG_PATH(tmpDir), "utf-8"));
      expect(config.llm.routes["agent.execute"]).toBe("heavy");
    });

    it("accepts a glob route key — prefix routing is the documented design", async () => {
      run(["llm.routes.prd.*", "standard", tmpDir]);

      const config = JSON.parse(await readFile(SHARED_CONFIG_PATH(tmpDir), "utf-8"));
      expect(config.llm.routes["prd.*"]).toBe("standard");
    });

    it("rejects a route value that is not a tier", async () => {
      const stderr = runFail(["llm.routes.prd.rename", "haiku", tmpDir]);
      expect(stderr).toMatch(/light.*standard.*heavy|tier/i);
    });

    it.each(["none", "minimal", "high", "max", "ultra"])("sets effort %s per class for provider validation", async (effort) => {
      run(["llm.effort.agent.execute", effort, tmpDir]);

      const config = JSON.parse(await readFile(SHARED_CONFIG_PATH(tmpDir), "utf-8"));
      expect(config.llm.effort["agent.execute"]).toBe(effort);
    });

    it("rejects an unknown effort level", async () => {
      const stderr = runFail(["llm.effort.agent.execute", "turbo", tmpDir]);
      expect(stderr).toMatch(/effort/i);
    });

    it("sets escalation.enabled as a boolean, not a string", async () => {
      run(["llm.escalation.enabled", "true", tmpDir]);

      const config = JSON.parse(await readFile(SHARED_CONFIG_PATH(tmpDir), "utf-8"));
      expect(config.llm.escalation.enabled).toBe(true);
    });

    it("sets escalation.maxSteps as a number", async () => {
      run(["llm.escalation.maxSteps", "1", tmpDir]);

      const config = JSON.parse(await readFile(SHARED_CONFIG_PATH(tmpDir), "utf-8"));
      expect(config.llm.escalation.maxSteps).toBe(1);
    });

    it("rejects a negative or non-integer maxSteps", async () => {
      expect(runFail(["llm.escalation.maxSteps", "-1", tmpDir])).toMatch(/maxSteps/i);
      expect(runFail(["llm.escalation.maxSteps", "1.5", tmpDir])).toMatch(/maxSteps/i);
    });

    it("hints the closest class when a route class looks mistyped", async () => {
      // The validator accepts any class on purpose (globs, newer classes), so
      // without the hint this write succeeds and silently matches nothing.
      const { stderr } = captureConfig(["llm.routes.agent.exceute", "heavy", tmpDir]);

      expect(stderr).toContain("agent.execute");
      expect(stderr).toMatch(/not a task class/i);

      // Advisory only — the value is still written.
      const config = JSON.parse(await readFile(SHARED_CONFIG_PATH(tmpDir), "utf-8"));
      expect(config.llm.routes["agent.exceute"]).toBe("heavy");
    });

    it("says nothing for a known class", async () => {
      const { stderr } = captureConfig(["llm.routes.agent.execute", "heavy", tmpDir]);
      expect(stderr).not.toMatch(/not a task class/i);
    });

    it("says nothing for a glob route key", async () => {
      const { stderr } = captureConfig(["llm.routes.prd.*", "standard", tmpDir]);
      expect(stderr).not.toMatch(/not a task class/i);
    });

    it("notes an unrecognized class without a suggestion when nothing is close", async () => {
      const { stderr } = captureConfig(["llm.routes.wildly.unrelated", "light", tmpDir]);
      expect(stderr).toMatch(/not a task class/i);
      expect(stderr).toMatch(/will not match/i);
    });

    it("lists the known task classes and their default tiers in help", async () => {
      const help = run(["--help", tmpDir]);

      expect(help).toContain("Known task classes");
      expect(help).toContain("agent.execute (standard)");
      expect(help).toContain("prd.rename (light)");
      expect(help).toContain("code.classify (light)");
    });

    it("documents the routing keys and the llm.model shorthand in help", async () => {
      const help = run(["--help", tmpDir]);

      expect(help).toContain("llm.tiers");
      expect(help).toContain("llm.routes");
      expect(help).toContain("llm.effort");
      expect(help).toContain("llm.escalation");
      expect(help).toMatch(/llm\.model/);
    });
  });
});


describe("writes to git-tracked machine-local configuration", () => {
  let dir;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ndx-tracked-local-write-"));
    await setupProject(dir);
    await writeFile(LOCAL_CONFIG_PATH(dir), "{}\n");
    execFileSync("git", ["init", "-q"], { cwd: dir });
    execFileSync("git", ["add", ".n-dx.local.json"], { cwd: dir });
  });
  afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  // A key goes to the credential store, never to this file, and the implicit
  // `auth api` is not written into repository config.
  it("stores a credential without printing it or persisting it in the tracked file", async () => {
    const key = "sk-ant-fixture-never-print";
    const result = spawnSync(process.execPath, [CLI_PATH, "config", "llm.claude.api_key", key, dir], { encoding: "utf8", env: hermeticEnv() });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("stored in the credential store");
    expect(result.stdout + result.stderr).not.toContain(key);
    expect(JSON.parse(await readFile(LOCAL_CONFIG_PATH(dir), "utf8"))).toEqual({});
  });
  it("warns for a nonsecret local setting", () => {
    const result = spawnSync(process.execPath, [CLI_PATH, "config", "cli.claudePath", "/fixture/claude", dir], { encoding: "utf8", env: hermeticEnv() });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toContain("repository config");
    expect(result.stderr).toContain("trust-gated");
  });
  // Nothing on disk, but git still has the entry: saveJSON would recreate the
  // committed path holding the key, ready for `git commit -a`.
  it("stores a credential and does not recreate the tracked file deleted from the work tree", async () => {
    await rm(LOCAL_CONFIG_PATH(dir));
    const key = "sk-ant-fixture-deleted-tracked";
    const result = spawnSync(process.execPath, [CLI_PATH, "config", "llm.claude.api_key", key, dir], { encoding: "utf8", env: hermeticEnv() });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("tracked by git");
    expect(result.stdout + result.stderr).not.toContain(key);
    expect(existsSync(LOCAL_CONFIG_PATH(dir))).toBe(false);
  });
});

describe("writes through a committed dangling symlink at the local config path", () => {
  let dir;
  let linked = false;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ndx-dangling-local-write-"));
    await setupProject(dir);
    // Windows without Developer Mode cannot create a symlink; the case is then
    // not reachable on this machine and the test skips itself.
    try { symlinkSync("missing-target.json", LOCAL_CONFIG_PATH(dir)); linked = true; } catch { linked = false; }
    if (!linked) return;
    execFileSync("git", ["init", "-q"], { cwd: dir });
    execFileSync("git", ["add", ".n-dx.local.json"], { cwd: dir });
  });
  afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  it("stores a credential and leaves the link in place, writing nothing through it", async (ctx) => {
    if (!linked) ctx.skip();
    const key = "sk-ant-fixture-dangling-link";
    const result = spawnSync(process.execPath, [CLI_PATH, "config", "llm.claude.api_key", key, dir], { encoding: "utf8", env: hermeticEnv() });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout + result.stderr).not.toContain(key);
    expect(lstatSync(LOCAL_CONFIG_PATH(dir)).isSymbolicLink()).toBe(true);
    expect(existsSync(join(dir, "missing-target.json"))).toBe(false);
  });
});
