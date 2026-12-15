#!/usr/bin/env node

/**
 * Run a vitest suite as an awkward developer machine would (macOS and Linux).
 *
 *   node scripts/hostile-profile.mjs                 # the root suite
 *   node scripts/hostile-profile.mjs tests/e2e/x.js  # any vitest arguments
 *   pnpm test:hostile
 *
 * The profile:
 *   - decoy `ndx` and `rex` first on PATH, which log and exit 97 if run;
 *   - a global git ignore file (`$XDG_CONFIG_HOME/git/ignore`, also named by
 *     a global gitconfig's core.excludesFile) that lists `.env`;
 *   - a GOPATH that does not exist;
 *   - an unusual memory size, injected into every node process
 *     (scripts/lib/hostile-memory.mjs).
 *
 * The suite must pass unchanged: the hermetic harness (tests/hermetic-harness.mjs)
 * and the tests themselves are what keep these out of a verdict. A decoy that
 * ran fails the run even when every test passed, naming its arguments.
 *
 * This is not hench's sandbox. A failure that comes only from a sandbox
 * refusing ports or a read under the home is not a profile finding; run this
 * outside the sandbox.
 */

import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { pathToFileURL } from "node:url";
import { invokedDirectly } from "./lib/invoked-directly.mjs";

const ROOT = join(import.meta.dirname, "..");

/** 6 GiB and 52 KiB total, 2 GiB and 28 KiB free: no real machine's numbers. */
export const HOSTILE_TOTALMEM = 6 * 1024 ** 3 + 13 * 4096;
export const HOSTILE_FREEMEM = 2 * 1024 ** 3 + 7 * 4096;

/** The decoys the profile puts first on PATH. */
export const DECOYS = ["ndx", "rex"];

/**
 * The sourcevision evals make real LLM calls, write .gitignore files into
 * tests/fixtures/sv-evals, and run only through `pnpm gauntlet:evals`. The
 * root runner (scripts/run-vitest-bind-aware.mjs, profile "root") excludes
 * them with this glob; the profile does too, so it runs the same files.
 */
export const EVALS_EXCLUDE = "**/sourcevision-evals/evals.test.js";

/** The vitest arguments the profile runs with. */
export function hostileVitestArgs(args) {
  return ["run", ...args, "--exclude", EVALS_EXCLUDE];
}

/**
 * Build the profile under a new temp directory.
 *
 * @param {Record<string, string | undefined>} [baseEnv]
 * @returns {{ dir: string, env: Record<string, string>, decoyLog: string }}
 */
export function buildHostileProfile(baseEnv = process.env) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "ndx-hostile-")));
  const bin = join(dir, "bin");
  const config = join(dir, "config");
  const decoyLog = join(dir, "decoys.log");
  mkdirSync(bin);
  mkdirSync(join(config, "git"), { recursive: true });

  for (const name of DECOYS) {
    const path = join(bin, name);
    writeFileSync(
      path,
      `#!/bin/sh\necho "${name} $*" >> '${decoyLog}'\necho "hostile profile: decoy ${name} ran" >&2\nexit 97\n`,
    );
    chmodSync(path, 0o755);
  }

  const ignore = join(config, "git", "ignore");
  writeFileSync(ignore, ".env\n");
  const gitconfig = join(dir, "gitconfig");
  writeFileSync(gitconfig, `[core]\n\texcludesFile = ${ignore}\n`);

  const memory = pathToFileURL(join(ROOT, "scripts", "lib", "hostile-memory.mjs")).href;
  const env = {
    ...baseEnv,
    PATH: [bin, baseEnv.PATH].filter(Boolean).join(delimiter),
    XDG_CONFIG_HOME: config,
    GIT_CONFIG_GLOBAL: gitconfig,
    GOPATH: join(dir, "no-such-gopath"),
    NDX_HOSTILE_TOTALMEM: String(HOSTILE_TOTALMEM),
    NDX_HOSTILE_FREEMEM: String(HOSTILE_FREEMEM),
    NODE_OPTIONS: [baseEnv.NODE_OPTIONS, `--import=${memory}`].filter(Boolean).join(" "),
  };
  return { dir, env, decoyLog };
}

/** Run vitest under the profile; returns the exit code. */
function main(args) {
  if (process.platform === "win32") {
    console.error("hostile-profile: macOS and Linux only.");
    return 2;
  }
  const profile = buildHostileProfile();
  try {
    console.log(`hostile profile in ${profile.dir}: decoy ${DECOYS.join(", ")} on PATH, .env in the global git ignore,`);
    console.log(`GOPATH ${profile.env.GOPATH} (missing), totalmem ${HOSTILE_TOTALMEM}, freemem ${HOSTILE_FREEMEM}`);
    const vitest = join(ROOT, "node_modules", "vitest", "vitest.mjs");
    const result = spawnSync(process.execPath, [vitest, ...hostileVitestArgs(args)], { cwd: ROOT, env: profile.env, stdio: "inherit" });
    const ran = existsSync(profile.decoyLog) ? readFileSync(profile.decoyLog, "utf-8").trim() : "";
    if (ran) {
      console.error(`hostile-profile: decoys ran, so something resolved a tool from PATH:\n${ran}`);
      return 1;
    }
    return result.status ?? 1;
  } finally {
    rmSync(profile.dir, { recursive: true, force: true });
  }
}

if (invokedDirectly(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
