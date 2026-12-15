/**
 * The harness's worker env hides ambient agent-run state from the suite, so a
 * test run inside an `ndx work` gate behaves as it does in CI.
 *
 * The file keeps its old name until the superseded setup files are deleted.
 *
 * @see tests/hermetic-harness.mjs
 */
import { describe, it, expect, afterEach } from "vitest";
import { readdirSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { installWorkerEnv, workerCodexHome } from "../hermetic-harness.mjs";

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
