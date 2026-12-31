import { describe, it, expect, afterEach } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitConfigReadRoots } from "../../../src/guard/git-config-roots.js";
import { createToolSandbox, createVendorCliSandbox } from "../../../src/guard/index.js";
import { prepareConfinedHooks } from "../../../src/guard/git-hooks.js";
import { detectSandboxBackend, wrapInSandbox } from "../../../src/prd/llm-gateway.js";
import { removeTempDirSync } from "../../../../../tests/temp-dir.mjs";

const made: string[] = [];
function tempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  made.push(dir);
  return dir;
}
const savedHome = process.env.HOME;
afterEach(() => {
  process.env.HOME = savedHome;
  for (const d of made.splice(0)) removeTempDirSync(d);
});

/** A temp home whose git config files are symlinks into a separate dotfiles directory. */
function dotfileHome(): { home: string; dotfiles: string } {
  const home = tempDir("hench-git-home-");
  const dotfiles = tempDir("hench-dotfiles-");
  mkdirSync(join(dotfiles, "git"), { recursive: true });
  writeFileSync(join(dotfiles, "git", "config"), "[user]\n\tname = Test\n\temail = t@example.com\n");
  writeFileSync(join(dotfiles, "git", "ignore"), "*.swp\n");
  writeFileSync(join(dotfiles, "gitconfig"), "[core]\n\tautocrlf = false\n");
  mkdirSync(join(home, ".config", "git"), { recursive: true });
  symlinkSync(join(dotfiles, "git", "config"), join(home, ".config", "git", "config"));
  symlinkSync(join(dotfiles, "git", "ignore"), join(home, ".config", "git", "ignore"));
  symlinkSync(join(dotfiles, "gitconfig"), join(home, ".gitconfig"));
  return { home, dotfiles };
}

const posixOnly = describe.skipIf(process.platform === "win32");

posixOnly("gitConfigReadRoots", () => {
  it("keeps the two roots when nothing exists", () => {
    const home = tempDir("hench-git-home-");
    expect(gitConfigReadRoots(home)).toEqual([join(home, ".gitconfig"), join(home, ".config", "git")]);
  });

  it("adds the resolved target file of ~/.gitconfig and each symlinked entry", () => {
    const { home, dotfiles } = dotfileHome();
    expect(gitConfigReadRoots(home).sort()).toEqual([
      join(home, ".gitconfig"),
      join(home, ".config", "git"),
      join(dotfiles, "gitconfig"),
      join(dotfiles, "git", "config"),
      join(dotfiles, "git", "ignore"),
    ].sort());
  });

  it("never grants a target's parent directory, nor a symlink to a directory", () => {
    const { home, dotfiles } = dotfileHome();
    mkdirSync(join(dotfiles, "hooks"));
    symlinkSync(join(dotfiles, "hooks"), join(home, ".config", "git", "hooks"));
    const roots = gitConfigReadRoots(home);
    expect(roots).not.toContain(dotfiles);
    expect(roots).not.toContain(join(dotfiles, "git"));
    expect(roots).not.toContain(join(dotfiles, "hooks"));
  });

  it("skips a dangling symlink without throwing", () => {
    const home = tempDir("hench-git-home-");
    mkdirSync(join(home, ".config", "git"), { recursive: true });
    symlinkSync(join(home, "gone"), join(home, ".config", "git", "config"));
    symlinkSync(join(home, "also-gone"), join(home, ".gitconfig"));
    expect(gitConfigReadRoots(home)).toEqual([join(home, ".gitconfig"), join(home, ".config", "git")]);
  });

  it("never grants a credential, by link name, target name or secret location", () => {
    const { home, dotfiles } = dotfileHome();
    writeFileSync(join(dotfiles, "git", "credentials"), "https://u:p@example.com\n");
    symlinkSync(join(dotfiles, "git", "credentials"), join(home, ".config", "git", "credentials"));
    writeFileSync(join(dotfiles, ".netrc"), "machine x\n");
    symlinkSync(join(dotfiles, ".netrc"), join(home, ".config", "git", "netrc-link"));
    mkdirSync(join(home, ".ssh"));
    writeFileSync(join(home, ".ssh", "id_rsa"), "key\n");
    symlinkSync(join(home, ".ssh", "id_rsa"), join(home, ".config", "git", "allowed_signers"));
    const roots = gitConfigReadRoots(home);
    expect(roots).not.toContain(join(dotfiles, "git", "credentials"));
    expect(roots).not.toContain(join(dotfiles, ".netrc"));
    expect(roots).not.toContain(join(home, ".ssh", "id_rsa"));
    expect(roots).toContain(join(dotfiles, "git", "config"));
  });

  it("grants targets reached through a symlinked ~/.config/git directory", () => {
    const home = tempDir("hench-git-home-");
    const dotfiles = tempDir("hench-dotfiles-");
    writeFileSync(join(dotfiles, "config"), "[user]\n");
    mkdirSync(join(home, ".config"));
    symlinkSync(dotfiles, join(home, ".config", "git"));
    const roots = gitConfigReadRoots(home);
    expect(roots).toContain(join(dotfiles, "config"));
    expect(roots).not.toContain(dotfiles);
  });
});

posixOnly("sandbox builders use gitConfigReadRoots", () => {
  const seatbelt = { name: "seatbelt" as const, available: true };
  const on = { mode: "on" as const, toolNetwork: "none" as const, source: "default" as const };

  function project(): string {
    const dir = tempDir("hench-git-proj-");
    execFileSync("git", ["init", "-q"], { cwd: dir });
    return dir;
  }

  it("tool, vendor-CLI and git-hook profiles grant the symlink targets", async () => {
    const { home, dotfiles } = dotfileHome();
    process.env.HOME = home;
    const target = join(dotfiles, "git", "ignore");
    const proj = project();

    const tool = createToolSandbox(proj, { setting: on, backend: seatbelt, env: {} })!;
    const cli = createVendorCliSandbox(proj, "claude", { cliBinary: process.execPath, setting: on, backend: seatbelt, env: {} })!;
    // Opt in via core.hooksPath, as git-hooks.test.ts does: the test setup's
    // GIT_CONFIG_GLOBAL points core.hooksPath at an empty directory.
    mkdirSync(join(proj, ".husky"));
    writeFileSync(join(proj, ".husky", "pre-commit"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    execFileSync("git", ["config", "core.hooksPath", ".husky"], { cwd: proj });
    const hooks = await prepareConfinedHooks(proj, { setting: on, backend: seatbelt, env: {} });
    try {
      expect(hooks).not.toBeNull();
      expect(tool.wrap("git", ["status"]).args[1]).toContain(target);
      expect(cli.wrap("claude", ["-p"]).args[1]).toContain(target);
      expect(readFileSync(join(hooks!.hooksPath, "pre-commit"), "utf-8")).toContain(target);
    } finally {
      tool.dispose();
      cli.dispose();
      hooks?.dispose();
    }
  });
});

/**
 * process.env without git's config overrides, homed at `home`. The test setup
 * points GIT_CONFIG_GLOBAL at a file the sandbox does not grant; git must read
 * the temp home's ~/.gitconfig instead, and no ungranted system config.
 */
function gitEnvFor(home: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^GIT_CONFIG_(GLOBAL|SYSTEM|NOSYSTEM|COUNT|PARAMETERS|KEY_\d+|VALUE_\d+)$/.test(key)) continue;
    env[key] = value;
  }
  return { ...env, HOME: home, XDG_CONFIG_HOME: join(home, ".config"), GIT_CONFIG_NOSYSTEM: "1" };
}

const backend = process.platform === "darwin" ? detectSandboxBackend() : undefined;
describe.skipIf(!backend || backend.name !== "seatbelt" || !backend.available)("seatbelt with symlinked git config", () => {
  it("runs git status when config and ignore are symlinks", () => {
    const { home } = dotfileHome();
    const repo = tempDir("hench-git-repo-");
    const scratch = tempDir("hench-git-tmp-");
    execFileSync("git", ["init", "-q"], { cwd: repo, env: gitEnvFor(home) });
    const inv = wrapInSandbox("git", ["status"], {
      kind: "tool",
      projectDir: repo,
      tmpDir: scratch,
      network: "none",
      homeDir: home,
      ndxHome: join(scratch, "ndx-home"),
      readOnlyRoots: gitConfigReadRoots(home),
    }, backend!);
    const out = spawnSync(inv.file, inv.args, {
      cwd: repo,
      env: { ...gitEnvFor(home), ...inv.env },
      encoding: "utf-8",
    });
    expect(out.stderr).not.toContain("unable to access");
    expect(out.status).toBe(0);
  });
});
