import { afterEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { detectSandboxBackend } from "../../../src/prd/llm-gateway.js";
import { validationGitRoots } from "../../../src/guard/validation-git.js";
import { execRepoShellCmd } from "../../../src/guard/sandbox.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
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
      ["submodule.example.active", "true"],
      ["submodule.example.url", "git@example.com:owner/project.git"],
    ]) git(anchor, "config", "--local", key, value);
    git(linked, "config", "--worktree", "core.untrackedCache", "true");
    expect(validationGitRoots(linked)).toContain(join(admin, "config.worktree"));
  });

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
      ["core.untrackedCache", "unexpected"],
      ["remote.origin.unknown-key", "true"],
      ["remote.origin.untrackedCache", "true"],
      ["branch.x.gh-resolved", "base"],
      ["submodule.example.update", "private"],
    ]) {
      writeFileSync(config, original);
      git(anchor, "config", "--file", config, key, value);
      expect(git(anchor, "config", "--file", config, "--no-includes", "--get", key).trim()).toBe(value);
      expect(validationGitRoots(linked), key).toBeNull();
    }
    writeFileSync(config, original);
    expect(validationGitRoots(linked)).toContain(join(admin, "index"));
    expect(validationGitRoots(linked)).not.toContain(join(anchor, ".git"));
  });

  it("refuses a well-formed pointer to an unregistered directory", () => {
    const { linked, root } = fixture();
    writeFileSync(join(linked, ".git"), "gitdir: " + root + "\n");
    expect(validationGitRoots(linked)).toBeNull();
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
    writeFileSync(join(common, "credentials"), "private");
    const files = [join(admin, "index"), join(common, "config"), join(common, "hooks", "pre-commit"),
      join(common, "refs", "heads", "new"), join(common, "index"), join(linked, ".git")];
    const result = await run(linked, `node -e 'const fs = require("fs");
      for (const path of ${JSON.stringify(files)}) {
        try { fs.appendFileSync(path, "changed"); process.exit(1); } catch {}
      }
      for (const path of ${JSON.stringify([join(root, "sibling", "tracked"), join(common, "credentials"), join(common,"index")])}) {
        try { fs.readFileSync(path); process.exit(2); } catch {}
      }'`);
    expect(result.exitCode, result.stderr).toBe(0);
  });

  it.each(["backlink", "common", "symlink"])("rejects a redirected %s before granting access", async kind => {
    const { linked, admin, root } = fixture();
    if (kind === "backlink") writeFileSync(join(admin, "gitdir"), join(root, "sibling", ".git"));
    if (kind === "common") writeFileSync(join(admin, "commondir"), root);
    if (kind === "symlink") {
      rmSync(join(admin, "index"));
      symlinkSync(join(root, "sibling", "tracked"), join(admin, "index"));
    }
    const result = await run(linked, "git ls-files");
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("worktree");
    expect(readFileSync(join(root, "sibling", "tracked"), "utf8")).toBe("initial\n");
  });
});
