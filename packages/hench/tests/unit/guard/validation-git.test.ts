import { afterEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { detectSandboxBackend } from "../../../src/prd/llm-gateway.js";
import { validationGitRoots } from "../../../src/guard/validation-git.js";
import { execRepoShellCmd } from "../../../src/guard/sandbox.js";
import { removeTempDirSync } from "../../../../../tests/temp-dir.mjs";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) removeTempDirSync(dir);
});

function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hench-git-read-")));
  dirs.push(root);
  const anchor = join(root, "main");
  const linked = join(root, "assigned");
  mkdirSync(anchor);
  const git = (cwd: string, ...args: string[]) => execFileSync("git", [
    "-c", "user.name=Fixture", "-c", "user.email=test@example.invalid",
    "-c", "commit.gpgsign=false", ...args,
  ], { cwd, encoding: "utf8", stdio: "pipe" });
  git(anchor, "init", "-q");
  writeFileSync(join(anchor, "tracked"), "initial\n");
  git(anchor, "add", "tracked");
  git(anchor, "commit", "-qm", "initial");
  git(anchor, "worktree", "add", "-q", "--detach", linked);
  git(anchor, "worktree", "add", "-q", "--detach", join(root, "sibling"));
  const admin = git(linked, "rev-parse", "--absolute-git-dir").trim();
  return { root, linked, anchor, admin, git };
}

const run = (cwd: string, command: string) => execRepoShellCmd(command, { cwd, timeout: 10_000, env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null" } },
  { setting: { mode: "on", toolNetwork: "none", source: "default" } });

describe.skipIf(process.platform === "win32")("validation Git roots", () => {
  it("accepts recognized desktop settings only in their Git sections", () => {
    const { anchor, linked, admin, git } = fixture();
    for (const [key, value] of [
      ["extensions.worktreeConfig", "true"],
      ["remote.origin.url", "https://example.com/owner/project.git"],
      ["remote.origin.gh-resolved", "base"],
      ["branch.x.vscode-merge-base", "origin/main"],
      ["pull.rebase", "false"],
      ["pull.ff", "only"],
      ["core.longpaths", "true"],
      ["branch.x.rebase", "merges"],
      ["rerere.enabled", "true"],
      ["rerere.autoupdate", "false"],
      ["merge.conflictStyle", "zdiff3"],
      ["submodule.example.active", "true"],
      ["submodule.example.url", "git@example.com:owner/project.git"],
    ]) git(anchor, "config", "--local", key, value);
    git(linked, "config", "--worktree", "core.untrackedCache", "true");
    expect(validationGitRoots(linked).roots).toContain(join(admin, "config.worktree"));
  });

  it("accepts both merge drivers installed by ndx init in a linked checkout", async () => {
    const { root, linked, anchor, git } = fixture();
    const home = join(root, "home");
    mkdirSync(home);
    const cli = join(import.meta.dirname, "../../../../core/cli.js");
    execFileSync(process.execPath, [cli, "init", "--no-llm", "--no-commit", "."], {
      cwd: anchor, stdio: "pipe", timeout: 60_000,
      env: { ...process.env, HOME: home, USERPROFILE: home, NDX_HOME: home, XDG_CONFIG_HOME: home,
        CODEX_HOME: join(home, ".codex"), GIT_CONFIG_GLOBAL: "/dev/null" },
    });
    for (const driver of ["rex-prd", "rex-state"]) {
      for (const key of ["name", "driver"]) {
        expect(git(linked, "config", "--local", "--get", "merge." + driver + "." + key).trim()).toBeTruthy();
      }
    }
    expect(validationGitRoots(linked).refusal).toBeUndefined();
    if (detectSandboxBackend().available) {
      const result = await run(linked, "git ls-files --error-unmatch tracked && git diff --exit-code HEAD -- tracked");
      expect(result.exitCode, result.stderr).toBe(0);
      expect(result.stdout.trim()).toBe("tracked");
    }
  }, 90_000);

  it("refuses valid Git config that carries credentials or unknown behavior", () => {
    const { linked, anchor, admin, git } = fixture();
    const config = join(anchor, ".git", "config");
    const original = readFileSync(config, "utf8");
    for (const [key, value] of [
      ["http.extraheader", "PRIVATE"],
      ["remote.origin.url", "https://token@example.com/repo"],
      ["submodule.example.url", "https://user:secret@example.com/repo"],
      ["credential.helper", "private"],
      ["include.path", "private"],
      ["core.fsmonitor", "private"],
      ["core.hooksPath", "private"],
      ["core.sshCommand", "private"],
      ["merge.rex-prd.driver", "rex merge-driver %O %A %B extra"],
      ["merge.rex-state.driver", "rex merge-driver %O %A %B"],
      ["merge.rex-state.name", "private"],
      ["merge.other.driver", "rex merge-driver %O %A %B"],
      ["merge.rex-prd.recursive", "private"],
      ["merge.conflictStyle", "private"],
      ["rerere.enabled", "private"],
      ["core.untrackedCache", "unexpected"],
      ["remote.origin.unknown-key", "true"],
      ["remote.origin.untrackedCache", "true"],
      ["branch.x.gh-resolved", "base"],
      ["submodule.example.update", "private"],
    ]) {
      writeFileSync(config, original);
      git(anchor, "config", "--file", config, key, value);
      expect(git(anchor, "config", "--file", config, "--no-includes", "--get", key).trim()).toBe(value);
      expect(validationGitRoots(linked).roots, key).toBeNull();
    }
    writeFileSync(config, original);
    expect(validationGitRoots(linked).roots).toContain(join(admin, "index"));
    expect(validationGitRoots(linked).roots).not.toContain(join(anchor, ".git"));
  });

  it("refuses a well-formed pointer to an unregistered directory", () => {
    const { linked, root } = fixture();
    writeFileSync(join(linked, ".git"), "gitdir: " + root + "\n");
    expect(validationGitRoots(linked).roots).toBeNull();
  });
});

describe.skipIf(!detectSandboxBackend().available)("validation with native Git confinement", () => {
  it.each(["anchor", "linked", "desktop"] as const)("reads the assigned index and diff in %s", async kind => {
    const f = fixture();
    const cwd = kind === "desktop" ? f.linked : f[kind];
    if (kind === "desktop") {
      f.git(f.anchor, "config", "--local", "extensions.worktreeConfig", "true");
      f.git(cwd, "config", "--worktree", "core.untrackedCache", "true");
    }
    writeFileSync(join(cwd, "tracked"), kind + "\n");
    for (const args of [["ls-files", "--error-unmatch", "tracked"], ["diff", "HEAD", "--", "tracked"]]) {
      const result = await run(cwd, "git " + args.join(" "));
      expect(result.exitCode, result.stderr).toBe(0);
      expect(result.stdout.trim()).toBe(f.git(cwd, ...args).trim());
    }
  });

  it("keeps the shared index, refs, controls, credentials and sibling private", async () => {
    const { linked, root, anchor, admin } = fixture();
    const common = join(anchor, ".git");
    const hook = join(common, "hooks", "pre-commit");
    const credentials = join(common, "credentials");
    const sharedIndex = join(common, "index");
    const newRef = join(common, "refs", "heads", "new");
    mkdirSync(join(common, "hooks"), { recursive: true });
    writeFileSync(hook, "private hook");
    writeFileSync(credentials, "private credentials");
    const hidden = [join(root, "sibling", "tracked"), credentials, sharedIndex, hook];
    const protectedFiles = [join(admin, "index"), join(common, "config"), join(linked, ".git"), ...hidden];
    const before = protectedFiles.map(path => readFileSync(path));
    expect(existsSync(newRef)).toBe(false);

    // Bubblewrap builds private parent directories for the individual binds.
    // Opening a hidden index with O_CREAT can create a scratch file there.
    // Probe existing host files without creation, and test creation under
    // the mounted refs directory separately.
    const result = await run(linked, `node -e 'const fs = require("fs");
      const assert = require("node:assert/strict");
      const denied = { code: /^(EACCES|EPERM|EROFS|ENOENT)$/ };
      for (const path of ${JSON.stringify(hidden)}) {
        assert.throws(() => fs.readFileSync(path), denied, "read " + path);
      }
      for (const path of ${JSON.stringify(protectedFiles)}) {
        assert.throws(() => fs.openSync(path, fs.constants.O_WRONLY | fs.constants.O_APPEND), denied, "write " + path);
      }
      const ref = ${JSON.stringify(newRef)};
      assert.throws(() => fs.writeFileSync(ref, "changed", { flag: "wx" }), denied, "create " + ref);'`);
    expect(result.exitCode, result.stderr).toBe(0);
    for (const [i, path] of protectedFiles.entries()) expect(readFileSync(path), path).toEqual(before[i]);
    expect(existsSync(newRef)).toBe(false);
  });

  it("identifies a refused worktree setting without printing values or masking unrelated failures", async () => {
    const { linked, admin, git } = fixture();
    const config = join(admin, "config.worktree");
    git(linked, "config", "--file", config, "core.fsmonitor", "PRIVATE");
    const result = await run(linked, "git ls-files");
    expect(result.exitCode).not.toBe(0);
    const hint = result.stderr.split("\n")[0];
    expect(hint).toMatch(/^Validation could not verify Git worktree metadata.*config.worktree.*core.fsmonitor/);
    expect(hint).not.toContain("PRIVATE");
    expect(hint).not.toContain(admin);
    const merged = await run(linked, "git ls-files 2>&1");
    expect(merged.stdout.split("\n")[0]).toBe(hint);
    const unrelated = await run(linked, "echo 'AssertionError: expected true' >&2; exit 1");
    expect(unrelated.stderr.trim()).toBe("AssertionError: expected true");
  });

  it("does not expose unrecognized keys, subsection names or control characters", async () => {
    const { linked, anchor } = fixture();
    writeFileSync(join(anchor, ".git", "config"), '[remote "PRIVATE"]\n  secret-key = value\u001b[2J\n');
    const result = await run(linked, "git ls-files");
    const hint = result.stderr.split("\n")[0];
    expect(hint).toMatch(/^Validation could not verify Git worktree metadata.*config.*line 2/);
    expect(hint).not.toMatch(/PRIVATE|secret-key|value|\u001b/);
  });

  it.each(["backlink", "common", "symlink", "missing"])("rejects a redirected %s before granting access", async kind => {
    const { linked, admin, root } = fixture();
    if (kind === "backlink") writeFileSync(join(admin, "gitdir"), join(root, "sibling", ".git"));
    if (kind === "common") writeFileSync(join(admin, "commondir"), root);
    if (kind === "missing") rmSync(join(admin, "commondir"));
    if (kind === "symlink") {
      rmSync(join(admin, "index"));
      symlinkSync(join(root, "sibling", "tracked"), join(admin, "index"));
    }
    const result = await run(linked, "git ls-files");
    expect(result.exitCode).not.toBe(0);
    const reason = kind === "symlink" ? "unsafe index" : kind === "missing" ? "unavailable" : "link mismatch";
    expect(result.stderr.split("\n")[0]).toContain(reason);
    expect(readFileSync(join(root, "sibling", "tracked"), "utf8")).toBe("initial\n");
  });
});
