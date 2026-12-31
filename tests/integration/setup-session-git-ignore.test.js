/**
 * The root setupFile's gitconfig keeps the host's default ignore and
 * attributes files out of fixture repositories.
 *
 * Unset, `core.excludesFile` falls back to `$XDG_CONFIG_HOME/git/ignore`
 * (`~/.config/git/ignore`), which GIT_CONFIG_GLOBAL does not replace. A host
 * file listing `.env` hid it from every fixture's `git status`, failing
 * hench's rollback and root git-preflight tests on that machine only.
 *
 * The file keeps its old name until the superseded setup files are deleted.
 *
 * @see tests/hermetic-harness.mjs
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTempDirSync } from "../temp-dir.mjs";

describe("the harness's fixture git config", () => {
  let root;
  let repo;
  let env;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "ndx-xdg-ignore-"));
    const xdg = join(root, "xdg");
    mkdirSync(join(xdg, "git"), { recursive: true });
    writeFileSync(join(xdg, "git", "ignore"), ".env\n");
    writeFileSync(join(xdg, "git", "attributes"), "*.txt binary\n");
    repo = join(root, "repo");
    mkdirSync(repo);
    env = { ...process.env, XDG_CONFIG_HOME: xdg };
    execFileSync("git", ["init", "-q"], { cwd: repo, env });
  });

  afterEach(() => {
    removeTempDirSync(root);
  });

  it("runs with the setupFile's GIT_CONFIG_GLOBAL in place", () => {
    // Without it the cases below would read the host's gitconfig and could
    // pass or fail for reasons of that machine.
    const path = process.env.GIT_CONFIG_GLOBAL;
    expect(path, "GIT_CONFIG_GLOBAL is unset").toBeTruthy();
    expect(existsSync(path), `GIT_CONFIG_GLOBAL names no file: ${path}`).toBe(true);
  });

  it("does not apply a host XDG git/ignore", () => {
    writeFileSync(join(repo, ".env"), "SECRET=1\n");
    const status = execFileSync("git", ["status", "--porcelain"], { cwd: repo, env, encoding: "utf-8" });
    expect(status).toContain("?? .env");
  });

  it("does not apply a host XDG git/attributes", () => {
    writeFileSync(join(repo, "notes.txt"), "x\n");
    const attrs = execFileSync("git", ["check-attr", "binary", "--", "notes.txt"], { cwd: repo, env, encoding: "utf-8" });
    expect(attrs.trim()).toBe("notes.txt: binary: unspecified");
  });
});
