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
  it("requires reciprocal pointers and refuses config credentials without disclosing them", () => {
    const { anchor, linked, admin, root } = fixture();
    const common = join(anchor, ".git");
    const config = join(common, "config");
    expect(validationGitRoots(linked)).toContain(join(admin, "index"));
    expect(validationGitRoots(linked)).not.toContain(common);
    const original = readFileSync(config, "utf8");
    for (const value of ['[http]\\n  extraheader = PRIVATE', '[remote "origin"]\\n  url = https://token@example.com/repo']) {
      writeFileSync(config, original + "\\n" + value + "\\n");
      expect(validationGitRoots(linked)).toBeNull();
    }
    writeFileSync(config, original);
    writeFileSync(join(linked, ".git"), "gitdir: " + root + "\\n");
    expect(validationGitRoots(linked)).toBeNull();
  });
});

describe.skipIf(!detectSandboxBackend().available)("validation with native Git confinement", () => {
  it.each(["anchor", "linked"] as const)("reads the assigned index and diff in %s", async kind => {
    const f = fixture();
    const cwd = f[kind];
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
