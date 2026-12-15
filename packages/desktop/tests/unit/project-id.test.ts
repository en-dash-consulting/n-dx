import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { deriveProjectId, locateCheckout, originUrlFromConfig, projectName, slugifyProjectId } from "../../src/main/project-id.js";

const dirs: string[] = [];
function tempDir(): string {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "ndx-desktop-repo-")));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const GIT_CONFIG = `[core]\n\tbare = false\n[remote "upstream"]\n\turl = git@example.com:other.git\n[remote "origin"]\n\turl = git@example.com:me/app.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`;

/** A main checkout at <root>/app and a linked worktree at <root>/app-feat, laid out as git does. */
function repoWithWorktree() {
  const root = tempDir();
  const main = join(root, "app");
  const linked = join(root, "app-feat");
  mkdirSync(join(main, ".git", "worktrees", "app-feat"), { recursive: true });
  writeFileSync(join(main, ".git", "config"), GIT_CONFIG);
  writeFileSync(join(main, ".git", "worktrees", "app-feat", "commondir"), "../..\n");
  mkdirSync(join(linked, "src"), { recursive: true });
  writeFileSync(join(linked, ".git"), `gitdir: ${join(main, ".git", "worktrees", "app-feat")}\n`);
  return { root, main, linked };
}

describe("locateCheckout", () => {
  it("finds the main checkout from a nested directory", () => {
    const { main } = repoWithWorktree();
    mkdirSync(join(main, "pkg", "deep"), { recursive: true });
    expect(locateCheckout(join(main, "pkg", "deep"))).toEqual({ repoRoot: main, worktree: main, remoteUrl: "git@example.com:me/app.git" });
  });

  it("resolves a linked worktree to its main checkout through commondir", () => {
    const { main, linked } = repoWithWorktree();
    expect(locateCheckout(join(linked, "src"))).toEqual({ repoRoot: main, worktree: linked, remoteUrl: "git@example.com:me/app.git" });
  });

  it("uses the directory itself outside git", () => {
    const dir = tempDir();
    expect(locateCheckout(dir)).toEqual({ repoRoot: dir, worktree: dir, remoteUrl: null });
  });
});

describe("originUrlFromConfig", () => {
  it("reads only remote.origin.url", () => {
    expect(originUrlFromConfig(GIT_CONFIG)).toBe("git@example.com:me/app.git");
    expect(originUrlFromConfig("[core]\n\tbare = false\n")).toBeNull();
  });
});

describe("projectName", () => {
  it("prefers rex's project name on either layout, else the basename", () => {
    const legacy = join(tempDir(), "legacy-repo");
    mkdirSync(join(legacy, ".rex"), { recursive: true });
    writeFileSync(join(legacy, ".rex", "config.json"), JSON.stringify({ project: " My App " }));
    expect(projectName(legacy)).toBe("My App");

    const current = join(tempDir(), "new-repo");
    mkdirSync(join(current, ".ndx", "rex"), { recursive: true });
    writeFileSync(join(current, ".ndx", "rex", "config.json"), JSON.stringify({ project: "Fresh" }));
    expect(projectName(current)).toBe("Fresh");

    expect(projectName(join(tempDir(), "plain"))).toBe("plain");
  });
});

describe("deriveProjectId (twin of packages/core/web.js)", () => {
  it("slugs the name", () => {
    expect(slugifyProjectId("My App!")).toBe("my-app");
    expect(slugifyProjectId("--")).toBe("project");
    expect(deriveProjectId("My App", { repoRoot: "/r", remoteUrl: null, registered: [] })).toBe("my-app");
  });

  it("reuses the id the same repository already holds", () => {
    expect(deriveProjectId("app", { repoRoot: "/r", remoteUrl: null, registered: [{ id: "app", repoRoot: "/r" }] })).toBe("app");
  });

  it("hashes the origin URL, else the path, when another repository holds the slug or it is reserved", () => {
    const sha6 = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 6);
    const taken = [{ id: "app", repoRoot: "/elsewhere" }];
    expect(deriveProjectId("app", { repoRoot: "/r", remoteUrl: "git@example.com:me/app.git", registered: taken })).toBe(`app-${sha6("git@example.com:me/app.git")}`);
    expect(deriveProjectId("app", { repoRoot: "/r", remoteUrl: null, registered: taken })).toBe(`app-${sha6("/r")}`);
    expect(deriveProjectId("X", { repoRoot: "/r", remoteUrl: null, registered: [] })).toBe(`x-${sha6("/r")}`);
  });
});
