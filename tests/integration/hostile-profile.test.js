/**
 * scripts/hostile-profile.mjs builds the awkward machine it claims to, and the
 * harness's fixture gitconfig defeats its global ignore file. The profile is
 * macOS and Linux only (its decoys are shell scripts).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EVALS_EXCLUDE } from "../../scripts/lib/evals-exclude.mjs";
import {
  DECOYS,
  HOSTILE_FREEMEM,
  HOSTILE_TOTALMEM,
  buildHostileProfile,
  hostileVitestArgs,
} from "../../scripts/hostile-profile.mjs";

describe("hostile profile vitest arguments", () => {
  it("excludes the sourcevision evals, as the root runner does", () => {
    // The literal, so a change to the shared pattern is deliberate.
    expect(EVALS_EXCLUDE).toBe("**/sourcevision-evals/evals.test.js");
    expect(hostileVitestArgs([])).toEqual(["run", "--exclude", "**/sourcevision-evals/evals.test.js"]);
    expect(hostileVitestArgs(["tests/e2e/x.test.js"]))
      .toEqual(["run", "tests/e2e/x.test.js", "--exclude", "**/sourcevision-evals/evals.test.js"]);
    // The runner passes the same shared constant; tests/unit/run-vitest-bind-aware.test.js
    // pins the arguments it actually spawns vitest with, literal included.
    const runner = readFileSync(join(import.meta.dirname, "../../scripts/run-vitest-bind-aware.mjs"), "utf-8");
    expect(runner).toContain(`import { EVALS_EXCLUDE } from "./lib/evals-exclude.mjs";`);
    expect(runner).toContain(`vitestArgs.push("--exclude", EVALS_EXCLUDE)`);
  });
});

describe.runIf(process.platform !== "win32")("hostile profile", () => {
  let profile;
  let repo;

  beforeAll(() => {
    profile = buildHostileProfile();
    repo = mkdtempSync(join(tmpdir(), "ndx-hostile-repo-"));
    execFileSync("git", ["init", "-q"], { cwd: repo });
    writeFileSync(join(repo, ".env"), "SECRET=1\n");
  });

  afterAll(() => {
    rmSync(profile.dir, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  });

  it("puts decoys first on PATH that log and exit 97", () => {
    for (const name of DECOYS) {
      const result = spawnSync(join(profile.dir, "bin", name), ["--probe"], { encoding: "utf-8" });
      expect(result.status).toBe(97);
    }
    expect(profile.env.PATH.split(":")[0]).toBe(join(profile.dir, "bin"));
    expect(readFileSync(profile.decoyLog, "utf-8")).toBe(DECOYS.map((name) => `${name} --probe\n`).join(""));
  });

  it("names a GOPATH that does not exist", () => {
    expect(existsSync(profile.env.GOPATH)).toBe(false);
  });

  it("hides .env from git through its global ignore file", () => {
    const status = execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], {
      cwd: repo,
      encoding: "utf-8",
      env: profile.env,
    });
    expect(status).not.toContain(".env");
  });

  it("is overruled by the harness's fixture gitconfig, which keeps .env visible", () => {
    // The worker's GIT_CONFIG_GLOBAL (tests/hermetic-harness.mjs) wins; the
    // profile's XDG ignore file would apply if core.excludesFile were unset.
    const env = { ...profile.env, GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL };
    const status = execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: repo, encoding: "utf-8", env });
    expect(status).toContain(".env");
  });

  it("reports its memory size to every node process, named imports included", () => {
    const out = execFileSync(
      process.execPath,
      ["--input-type=module", "-e", 'import { totalmem, freemem } from "node:os"; console.log(totalmem(), freemem());'],
      { encoding: "utf-8", env: profile.env },
    );
    expect(out.trim()).toBe(`${HOSTILE_TOTALMEM} ${HOSTILE_FREEMEM}`);
  });
});
