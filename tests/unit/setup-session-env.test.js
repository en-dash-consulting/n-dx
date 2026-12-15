/**
 * The root setupFile hides ambient agent-run state from the suite, so a test
 * run inside an `ndx work` gate behaves as it does in CI.
 *
 * @see tests/setup-session-env.js
 */
import { describe, it, expect, afterEach } from "vitest";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";

const SETUP = new URL("../setup-session-env.js", import.meta.url).href;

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

describe("setup-session-env", () => {
  const names = ["NDX_AGENT_RUN", "NDX_VALIDATION_SLOTS", ...Object.keys(GIT_HOST_ENV)];
  const prev = Object.fromEntries(names.map((name) => [name, process.env[name]]));

  afterEach(() => {
    for (const name of names) {
      if (prev[name] === undefined) delete process.env[name];
      else process.env[name] = prev[name];
    }
  });

  it("clears NDX_AGENT_RUN, which an ndx work run's test gate inherits", async () => {
    process.env.NDX_AGENT_RUN = "1";
    // A query string makes a fresh module instance; the setupFile already ran the plain URL.
    await import(`${SETUP}?agent-run`);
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
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("names the shared git config by its content", async () => {
    const { gitConfigFileName } = await import(SETUP);
    const a = "[core]\n\texcludesFile = /x/no-excludes\n";
    const b = "[core]\n\tautocrlf = false\n";
    expect(gitConfigFileName(a)).toMatch(/^gitconfig-[0-9a-f]{12}$/);
    expect(gitConfigFileName(a)).toBe(gitConfigFileName("[core]\n\texcludesFile = /x/no-excludes\n"));
    expect(gitConfigFileName(a)).not.toBe(gitConfigFileName(b));
  });

  it("gives identical content one file and different content its own", async () => {
    const { writeSharedGitConfig } = await import(SETUP);
    const dir = mkdtempSync(join(tmpdir(), "setup-session-shared-"));
    try {
      const a = writeSharedGitConfig(dir, "[user]\n\tname = A\n");
      expect(writeSharedGitConfig(dir, "[user]\n\tname = A\n")).toBe(a);
      const b = writeSharedGitConfig(dir, "[user]\n\tname = B\n");
      expect(b).not.toBe(a);
      expect(readFileSync(a, "utf-8")).toBe("[user]\n\tname = A\n");
      // No staging file is left behind.
      expect(readdirSync(dir).sort()).toEqual([basename(a), basename(b)].sort());
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps its git config when another revision's setup shares the tmpdir", async () => {
    // Reproduces the cross-revision overwrite: this revision's setup loads in a
    // child with its own tmpdir, then a revision without core.excludesFile
    // (main before the excludes fix) writes its config into the same directory.
    const { writeSharedGitConfig } = await import(SETUP);
    const root = mkdtempSync(join(tmpdir(), "setup-session-revisions-"));
    try {
      const tmp = join(root, "tmp");
      mkdirSync(tmp);
      const tmpEnv = { TMPDIR: tmp, TMP: tmp, TEMP: tmp };
      const globalPath = execFileSync(
        process.execPath,
        ["--input-type=module", "-e", `await import(${JSON.stringify(SETUP)}); process.stdout.write(process.env.GIT_CONFIG_GLOBAL);`],
        { env: { ...process.env, ...tmpEnv }, encoding: "utf-8" },
      );
      const ours = readFileSync(globalPath, "utf-8");
      expect(ours).toContain("excludesFile");

      const otherRevision = "[user]\n\tname = Test\n\temail = test@test.com\n[core]\n\tautocrlf = false\n";
      writeSharedGitConfig(dirname(globalPath), otherRevision);
      expect(readFileSync(globalPath, "utf-8")).toBe(ours);

      const xdg = join(root, "xdg");
      mkdirSync(join(xdg, "git"), { recursive: true });
      writeFileSync(join(xdg, "git", "ignore"), ".env\n");
      const repo = join(root, "repo");
      mkdirSync(repo);
      writeFileSync(join(repo, ".env"), "SECRET=1\n");
      const env = { ...process.env, XDG_CONFIG_HOME: xdg, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: globalPath };
      const git = (...args) => execFileSync("git", args, { cwd: repo, env, encoding: "utf-8", stdio: "pipe" });
      git("init", "-q");
      expect(git("status", "--porcelain")).toContain("?? .env");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("clears NDX_VALIDATION_SLOTS, which a machine may set in its shell profile", async () => {
    process.env.NDX_VALIDATION_SLOTS = "3";
    await import(`${SETUP}?validation-slots`);
    expect(process.env.NDX_VALIDATION_SLOTS).toBeUndefined();
  });

  it("clears git's command-line config and repository location inherited from the host", async () => {
    Object.assign(process.env, GIT_HOST_ENV);
    await import(`${SETUP}?git-local-env`);
    for (const name of Object.keys(GIT_HOST_ENV)) {
      expect(process.env[name], name).toBeUndefined();
    }
  });
});
