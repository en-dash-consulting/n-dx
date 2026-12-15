/**
 * Test command resolution with config fallback and interactive prompt.
 *
 * Resolution chain:
 * 1. .hench/config.json fullTestCommand
 * 2. .n-dx.json hench.fullTestCommand
 * 3. Auto-detect from package.json (test, test:all scripts)
 * 4. Interactive prompt (when none found or execution denied)
 *
 * User-supplied commands are persisted to .hench/config.json for future runs.
 */

import { access, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { resolveLayout } from "../prd/llm-gateway.js";
import { applyGateTemplate } from "./test-gate-template.js";
import { detectPhpunitCommand, PHPUNIT_BINARY, PHPUNIT_CONFIG_FILES } from "./php-guards.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface TestCommandResolverOptions {
  /** Project root directory. */
  projectDir: string;
  /** Hench config directory (.hench). */
  henchDir: string;
  /** Current hench config with potential fullTestCommand / testGate.command fields. */
  config?: { fullTestCommand?: string; testGate?: { command?: string }; repositoryTestCommandsWithheld?: boolean };
  /** Commit `{base}` in `testGate.command` is replaced with. */
  base?: string;
}

export interface TestCommandResolveResult {
  /** The resolved test command. */
  command: string;
  /** Where the command came from. */
  source: "test-gate-template" | "config" | "project-config" | "auto-detect" | "user-prompt";
  /** Whether the command was newly persisted to config. */
  persisted?: boolean;
  /** The SHA substituted for `{base}`, when the template used it. */
  base?: string;
  /**
   * Why `testGate.command` was configured but not used. `command` is then
   * what the resolver would have returned without the template.
   */
  scopeFallback?: string;
}

// ---------------------------------------------------------------------------
// Config loading
// ---------------------------------------------------------------------------

/**
 * Load the project config and extract hench.fullTestCommand if present.
 */
async function loadProjectConfig(projectDir: string): Promise<string | undefined> {
  try {
    const configPath = resolveLayout(projectDir).configFile;
    const content = await readFile(configPath, "utf-8");
    const config = JSON.parse(content) as Record<string, unknown>;
    const hench = config.hench as Record<string, unknown> | undefined;
    return typeof hench?.fullTestCommand === "string" ? hench.fullTestCommand : undefined;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Auto-detection from the project shape
// ---------------------------------------------------------------------------

/** True when the file at `path` exists. */
async function fileExists(path: string): Promise<boolean> {
  try { await access(path); return true; } catch { return false; }
}

/**
 * True when a Makefile in projectDir defines a `validate` target. A Makefile
 * `validate` target is a strong signal that the project author has wrapped
 * their full gate (build + tests + lint + custom checks) behind a single
 * command — much more reliable than running `swift test` / `cargo test` in
 * isolation. We accept either GNU Makefile (uppercase M) or "makefile".
 */
async function makefileHasValidateTarget(projectDir: string): Promise<boolean> {
  for (const name of ["Makefile", "makefile", "GNUmakefile"]) {
    try {
      const content = await readFile(join(projectDir, name), "utf-8");
      // Match a target line "validate:" at column 1 (Makefile targets always
      // start in column 1 — anything indented is a recipe line).
      if (/^validate\s*:/m.test(content)) return true;
    } catch {
      // Try the next filename.
    }
  }
  return false;
}

/** True when any top-level dir ends in .xcodeproj or .xcworkspace. */
async function hasXcodeProjectMarker(projectDir: string): Promise<boolean> {
  try {
    const entries = await readdir(projectDir, { withFileTypes: true });
    return entries.some(
      (e) => e.isDirectory() && (e.name.endsWith(".xcodeproj") || e.name.endsWith(".xcworkspace")),
    );
  } catch {
    return false;
  }
}

/** True when package.json declares a non-empty `name` script. */
async function hasPackageScript(projectDir: string, name: string): Promise<boolean> {
  try {
    const pkg = JSON.parse(await readFile(join(projectDir, "package.json"), "utf-8")) as Record<string, unknown>;
    const scripts = pkg.scripts as Record<string, string> | undefined;
    return Boolean(scripts?.[name]);
  } catch {
    return false;
  }
}

/** One project shape auto-detection recognises, and the command it runs. */
export interface TestEntryPoint {
  /** What the project needs, as the bootstrap brief names it. */
  marker: string;
  command: string;
  detect(projectDir: string): Promise<boolean>;
}

/**
 * Every test entry point the gate auto-detects, first match winning. The
 * bootstrap brief (agent/planning/test-gate-bootstrap.ts) lists these to the
 * agent, so a suite it sets up is one the next run's gate finds.
 *
 * A Makefile `validate` target comes first: it is the canonical "full gate"
 * wrapper in many projects (Swift, Go, mixed), so it is preferred over the raw
 * language toolchain. PHPUnit needs both a config and the installed binary.
 */
export const TEST_ENTRY_POINTS: readonly TestEntryPoint[] = [
  { marker: "a Makefile `validate` target", command: "make validate", detect: makefileHasValidateTarget },
  { marker: "a package.json `test:all` script", command: "npm run test:all", detect: (dir) => hasPackageScript(dir, "test:all") },
  { marker: "a package.json `test` script", command: "npm run test", detect: (dir) => hasPackageScript(dir, "test") },
  {
    marker: "Package.swift or an .xcodeproj/.xcworkspace",
    command: "swift test",
    detect: async (dir) => (await fileExists(join(dir, "Package.swift"))) || hasXcodeProjectMarker(dir),
  },
  { marker: "Cargo.toml", command: "cargo test", detect: (dir) => fileExists(join(dir, "Cargo.toml")) },
  { marker: "go.mod", command: "go test ./...", detect: (dir) => fileExists(join(dir, "go.mod")) },
  {
    marker: `${PHPUNIT_CONFIG_FILES.join(" or ")} with ${PHPUNIT_BINARY} installed`,
    command: PHPUNIT_BINARY,
    detect: async (dir) => (await detectPhpunitCommand(dir)) !== undefined,
  },
  {
    marker: "pyproject.toml or requirements.txt",
    command: "pytest",
    detect: async (dir) => (await fileExists(join(dir, "pyproject.toml"))) || fileExists(join(dir, "requirements.txt")),
  },
];

/**
 * Auto-detect a full-suite test command from the project shape: the first of
 * {@link TEST_ENTRY_POINTS} that matches. Returns undefined when none does;
 * the resolver then prompts or surfaces a clear "configure a test command" error.
 *
 * ## Contract with the gate's output parser
 *
 * Nothing here appends a machine-readable reporter flag, and that is deliberate.
 * The commands returned are the project's OWN entry points — `make validate`,
 * `npm run test`, `cargo test`, `pytest` — and their output format is the
 * project's business. Adding `--reporter=json` would mean guessing the runner
 * behind an arbitrary script, and guessing wrong turns a working gate into a
 * broken one (`npm run test -- --reporter=json` fails outright against a script
 * that is not vitest).
 *
 * So the obligation sits on the parser instead: `parseVitestOutput` reads vitest
 * JSON when it is offered and falls back to surfacing raw output otherwise. It
 * must never require a format this function cannot promise. See its docblock —
 * assuming JSON here was what rendered real failures as `0/0 package(s) failed`
 * with no reason attached.
 */
async function autoDetectTestCommand(projectDir: string): Promise<string | undefined> {
  for (const entry of TEST_ENTRY_POINTS) {
    if (await entry.detect(projectDir)) return entry.command;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Interactive prompt with SIGINT handling
// ---------------------------------------------------------------------------

/**
 * Prompt user for test command with explanation of full-suite requirement.
 * Shows opt-out flag and clear messaging.
 */
async function promptForTestCommand(): Promise<string | undefined> {
  const { createInterface } = await import("node:readline");

  return new Promise<string | undefined>((resolve) => {
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    // Suspend SIGINT listeners during prompt
    const savedListeners = process.listeners("SIGINT") as Array<(...args: unknown[]) => void>;
    for (const listener of savedListeners) {
      process.removeListener("SIGINT", listener);
    }

    let settled = false;
    const finish = (value: string | undefined): void => {
      if (settled) return;
      settled = true;

      process.removeListener("SIGINT", onInterrupt);
      rl.removeListener("SIGINT", onInterrupt);
      rl.close();

      // Restore outer SIGINT listeners
      for (const listener of savedListeners) {
        process.on("SIGINT", listener);
      }

      resolve(value);
    };

    const onInterrupt = (): void => {
      console.log("\nTest command resolution cancelled.");
      finish(undefined);
    };

    process.on("SIGINT", onInterrupt);
    rl.on("SIGINT", onInterrupt);

    const prompt = `
┌─────────────────────────────────────────────────────────────────────────┐
│ Test Suite Command Required                                             │
├─────────────────────────────────────────────────────────────────────────┤
│                                                                          │
│ The mandatory pre-commit gate needs to run your entire test suite       │
│ before allowing commits. No test command could be auto-detected.        │
│                                                                          │
│ Provide your test command (e.g. "pnpm test" or "npm run test:all"):     │
│                                                                          │
│ Alternatives:                                                           │
│   • Press Ctrl+C to cancel                                              │
│   • Use --skip-test-gate to opt out (not recommended)                   │
│                                                                          │
└─────────────────────────────────────────────────────────────────────────┘

Test command: `;

    rl.question(prompt, (input: string) => {
      finish(input.trim() || undefined);
    });
  });
}

// ---------------------------------------------------------------------------
// Config persistence
// ---------------------------------------------------------------------------

/**
 * Save test command to .hench/config.json.
 * Loads existing config, updates fullTestCommand, and writes back.
 */
async function persistTestCommand(
  henchDir: string,
  command: string,
): Promise<void> {
  try {
    const { readFile: readFileSync, writeFile: writeFileSync } = await import("node:fs/promises");
    const configPath = join(henchDir, "config.json");

    // Load existing config
    let config: Record<string, unknown>;
    try {
      const content = await readFileSync(configPath, "utf-8");
      config = JSON.parse(content);
    } catch {
      config = {};
    }

    // Update test command
    config.fullTestCommand = command;

    // Write back with canonical formatting
    const { toCanonicalJSON } = await import("../prd/llm-gateway.js");
    await writeFileSync(configPath, toCanonicalJSON(config), "utf-8");
  } catch (err) {
    // Best-effort — don't fail the run if we can't persist
    console.warn(`Warning: could not persist test command to config: ${(err as Error).message}`);
  }
}

// ---------------------------------------------------------------------------
// Main resolver
// ---------------------------------------------------------------------------

/**
 * Resolve the test command with config fallback and interactive prompt.
 *
 * Returns the resolved command and its source. In autonomous mode (--auto, --loop)
 * without a resolvable command, throws with clear guidance.
 */
export async function resolveTestCommand(
  options: TestCommandResolverOptions,
  autonomous?: boolean,
): Promise<TestCommandResolveResult> {
  // 0. hench.testGate.command template — outranks everything below. Its
  // .n-dx.json form reaches here already merged into `options.config`.
  const template = options.config?.testGate?.command;
  let scopeFallback: string | undefined;
  if (template) {
    const applied = applyGateTemplate(template, options.base);
    if (applied.ok) {
      return {
        command: applied.command,
        source: "test-gate-template",
        ...(applied.base ? { base: applied.base } : {}),
      };
    }
    scopeFallback = applied.reason;
  }

  const resolved = await resolveUntemplatedTestCommand(options, autonomous);
  return scopeFallback ? { ...resolved, scopeFallback } : resolved;
}

/**
 * The command the gate would run without asking anyone: `testGate.command`,
 * `.hench/config.json`, `.n-dx.json`, then auto-detection. Never prompts and
 * never writes. Undefined when the gate would have to prompt or fail.
 */
export async function probeTestCommand(
  options: TestCommandResolverOptions,
): Promise<string | undefined> {
  if (options.config?.testGate?.command) return options.config.testGate.command;
  return (await findTestCommand(options))?.command;
}

/** Steps 1-3 of the untemplated chain. */
async function findTestCommand(
  options: TestCommandResolverOptions,
): Promise<TestCommandResolveResult | undefined> {
  // 1. Check .hench/config.json
  if (options.config?.fullTestCommand) {
    return {
      command: options.config.fullTestCommand,
      source: "config",
    };
  }

  // 2. Check .n-dx.json — unless repository trust withheld the repository's
  // test commands (store/trust.ts), which this would read straight back.
  const projectConfigCommand = options.config?.repositoryTestCommandsWithheld
    ? undefined
    : await loadProjectConfig(options.projectDir);
  if (projectConfigCommand) {
    return {
      command: projectConfigCommand,
      source: "project-config",
    };
  }

  // 3. Auto-detect from package.json
  const autoDetected = await autoDetectTestCommand(options.projectDir);
  if (autoDetected) {
    return {
      command: autoDetected,
      source: "auto-detect",
    };
  }
  return undefined;
}

async function resolveUntemplatedTestCommand(
  options: TestCommandResolverOptions,
  autonomous?: boolean,
): Promise<TestCommandResolveResult> {
  const found = await findTestCommand(options);
  if (found) return found;

  // 4. No command found — prompt or error
  if (autonomous) {
    throw new Error(
      // The run classifier (agent/analysis/run-verdict.ts) matches this line.
      `No test command configured and none could be auto-detected.\n` +
      `Provide a command in one of these ways:\n` +
      `  1. Edit .hench/config.json and add: { "fullTestCommand": "..." }\n` +
      `  2. Edit .n-dx.json and add: { "hench": { "fullTestCommand": "..." } }\n` +
      `  3. Add "test" or "test:all" script to package.json\n` +
      `  4. Opt out with --skip-test-gate (not recommended)\n\n` +
      `Run in interactive mode (without --auto or --loop) to be prompted.`,
    );
  }

  // Interactive prompt (TTY only)
  if (!process.stdin.isTTY) {
    throw new Error(
      `No test command configured and stdin is not a TTY.\n` +
      `Provide a command in one of these ways (see above) or run in interactive mode.`,
    );
  }

  const userCommand = await promptForTestCommand();
  if (!userCommand) {
    throw new Error(
      `Test command resolution required but was cancelled by user.\n` +
      `Provide a command or use --skip-test-gate to opt out.`,
    );
  }

  // Persist to config for future runs
  await persistTestCommand(options.henchDir, userCommand);

  return {
    command: userCommand,
    source: "user-prompt",
    persisted: true,
  };
}
