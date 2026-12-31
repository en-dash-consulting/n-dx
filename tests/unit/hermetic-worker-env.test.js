/**
 * The harness's worker env hides ambient agent-run state from the suite, so a
 * test run inside an `ndx work` gate behaves as it does in CI, and gives each
 * worker a git config no other checkout or worker can replace.
 *
 * @see tests/hermetic-harness.mjs
 */
import { describe, it, expect, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { RUN_ID_ENV, claudeConfigDir, installWorkerEnv, workerCodexHome } from "../hermetic-harness.mjs";
import { removeTempDirSync } from "../temp-dir.mjs";

// Location values must be paths that do not exist, so nothing can act on a
// real repository if the setup failed to clear them.
const noSuchGitDir = join(tmpdir(), "ndx-no-such-git-dir");
const GIT_HOST_ENV = {
  GIT_CONFIG_PARAMETERS: "'safe.bareRepository=explicit' 'core.fsmonitor='",
  GIT_CONFIG_COUNT: "1",
  GIT_CONFIG_KEY_0: "safe.bareRepository",
  GIT_CONFIG_VALUE_0: "explicit",
  GIT_DIR: noSuchGitDir,
  GIT_WORK_TREE: join(noSuchGitDir, "work-tree"),
  GIT_INDEX_FILE: join(noSuchGitDir, "index"),
  GIT_COMMON_DIR: join(noSuchGitDir, "common"),
};

describe("installWorkerEnv", () => {
  const names = ["NDX_AGENT_RUN", "NDX_HOME", "NDX_VALIDATION_SLOT_DIR", "NDX_VALIDATION_SLOTS", "CODEX_HOME", ...Object.keys(GIT_HOST_ENV)];
  const prev = Object.fromEntries(names.map((name) => [name, process.env[name]]));

  afterEach(() => {
    for (const name of names) {
      if (prev[name] === undefined) delete process.env[name];
      else process.env[name] = prev[name];
    }
  });

  it("clears NDX_AGENT_RUN, which an ndx work run's test gate inherits", () => {
    process.env.NDX_AGENT_RUN = "1";
    installWorkerEnv();
    expect(process.env.NDX_AGENT_RUN).toBeUndefined();
  });

  it("keeps a host git ignore file from hiding fixture files", () => {
    // A developer's ~/.config/git/ignore listing .env, found via XDG_CONFIG_HOME.
    const root = mkdtempSync(join(tmpdir(), "setup-session-excludes-"));
    try {
      const xdg = join(root, "xdg");
      mkdirSync(join(xdg, "git"), { recursive: true });
      writeFileSync(join(xdg, "git", "ignore"), ".env\n");
      const repo = join(root, "repo");
      mkdirSync(repo);
      writeFileSync(join(repo, ".env"), "SECRET=1\n");
      const env = { ...process.env, XDG_CONFIG_HOME: xdg, GIT_CONFIG_NOSYSTEM: "1" };
      const git = (...args) => execFileSync("git", args, { cwd: repo, env, encoding: "utf-8", stdio: "pipe" });
      git("init", "-q");
      expect(git("status", "--porcelain")).toContain("?? .env");
    } finally {
      removeTempDirSync(root);
    }
  });

  it("keeps its git config inside this worker's own harness root, where no other checkout or worker writes", () => {
    // A config at a path shared on the machine was replaced mid-run by another
    // checkout's setup writing different content (#1181). The harness root is
    // a fresh mkdtemp directory per worker, so nothing else can name the file.
    const root = dirname(claudeConfigDir());
    expect(dirname(root)).toBe(realpathSync(tmpdir()));
    // Under the run globalSetup the name carries this run's id, so its
    // teardown removes it; without one, the plain form.
    const runId = process.env[RUN_ID_ENV];
    expect(basename(root)).toMatch(runId ? new RegExp(`^ndx-h-${runId}-.{6}$`) : /^ndx-h-.{6}$/);
    const config = process.env.GIT_CONFIG_GLOBAL;
    expect(config).toBe(join(root, "git", "gitconfig"));
    expect(readFileSync(config, "utf-8")).toContain(
      `excludesFile = ${join(root, "git", "ignore").split("\\").join("/")}`,
    );
    installWorkerEnv();
    expect(process.env.GIT_CONFIG_GLOBAL).toBe(config);
  });

  it("clears git's command-line config and repository location inherited from the host", () => {
    Object.assign(process.env, GIT_HOST_ENV);
    installWorkerEnv();
    for (const name of Object.keys(GIT_HOST_ENV)) {
      expect(process.env[name], name).toBeUndefined();
    }
  });

  it("keeps the same temp ndx home across calls and clears the inherited slot", () => {
    const home = process.env.N_DX_HOME;
    process.env.NDX_HOME = join(noSuchGitDir, "real-home");
    process.env.NDX_VALIDATION_SLOT_DIR = join(noSuchGitDir, "slot");
    installWorkerEnv();
    expect(process.env.N_DX_HOME).toBe(home);
    expect(process.env.NDX_HOME).toBeUndefined();
    expect(process.env.NDX_VALIDATION_SLOT_DIR).toBeUndefined();
  });

  it("clears an inherited NDX_VALIDATION_SLOTS, so a held slot is the only one", () => {
    process.env.NDX_VALIDATION_SLOTS = "4";
    installWorkerEnv();
    expect(process.env.NDX_VALIDATION_SLOTS).toBeUndefined();
  });

  it("points CODEX_HOME at the worker's empty temp directory, neither the real ~/.codex nor inside it, replacing an inherited one", () => {
    const codexHome = workerCodexHome();
    expect(process.env.CODEX_HOME).toBe(codexHome);
    expect(dirname(resolve(codexHome))).toBe(resolve(tmpdir()));
    // Real paths, case-folded on Windows, so a short (8.3) or differently cased
    // spelling of ~/.codex cannot slip past. The temp folder may itself be
    // inside the home folder (the Windows default), so only ~/.codex is barred.
    const fold = (p) => (process.platform === "win32" ? p.toLowerCase() : p);
    const realCodex = fold(join(realpathSync.native(homedir()), ".codex"));
    const home = fold(realpathSync.native(codexHome));
    expect(home).not.toBe(realCodex);
    expect(home.startsWith(realCodex + sep)).toBe(false);
    expect(readdirSync(codexHome)).toEqual([]);
    process.env.CODEX_HOME = join(homedir(), ".codex");
    installWorkerEnv();
    expect(process.env.CODEX_HOME).toBe(codexHome);
  });
});
