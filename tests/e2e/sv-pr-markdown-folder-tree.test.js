/**
 * `sv pr-markdown` on a folder-tree project.
 *
 * This is the regression test for a live defect: the PR markdown's branch-work
 * collector used to read `.rex/prd.md`, which does not exist once a project has
 * migrated to `.rex/prd_tree/`. Every folder-tree project — which is every
 * project — therefore got an empty Completed Work section, and nothing failed
 * to say so. The collector now goes through rex (`rex tree --format=json` and
 * `rex tree-diff --json`), and this test is the one that runs those spawns for
 * real rather than against a double.
 *
 * It deliberately asserts on the *rendered* markdown rather than on the
 * collector's return value: the defect was invisible at every layer except the
 * output a human reads, so that is the layer worth pinning.
 *
 * Rex output over the default 1 MiB stdout buffer is covered by
 * `packages/sourcevision/tests/integration/rex-cli-resolution.test.ts`.
 *
 * @see packages/sourcevision/src/analyzers/branch-work-collector.ts
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, writeFile, mkdir, chmod } from "node:fs/promises";
import { join } from "node:path";
import { run, createTmpDir, removeTmpDir } from "./e2e-helpers.js";

function git(cwd, args) {
  execFileSync("git", args, { cwd, stdio: "pipe" });
}

/**
 * A directory holding a decoy `rex` that records each run and answers with a
 * PRD of its own.
 *
 * sourcevision must read the PRD with its own install's rex, never the `rex`
 * PATH finds first: on a developer machine that is another checkout's or a
 * global install's, at another version. With the decoy first on PATH, a report
 * naming this fixture's work and an absent marker prove which rex answered.
 * Both forms are written so the decoy is found on every platform.
 */
async function decoyRexDir(root) {
  const binDir = join(root, "decoy-bin");
  await mkdir(binDir, { recursive: true });
  const marker = join(binDir, "decoy-ran.log");
  const prd = '{"items":[{"id":"decoy","title":"Decoy task","level":"task","status":"completed"}]}';

  const posix = join(binDir, "rex");
  await writeFile(posix, `#!/bin/sh\necho "$@" >> "${marker}"\necho '${prd}'\n`, "utf-8");
  await chmod(posix, 0o755);
  await writeFile(
    join(binDir, "rex.cmd"),
    `@echo off\r\n>>"${marker}" echo %*\r\necho ${prd}\r\n`,
    "utf-8",
  );

  return { binDir, marker };
}

describe("sv pr-markdown on a folder-tree project", () => {
  let root;
  let projectDir;
  let markdown;
  let decoyBin;
  let decoyMarker;

  beforeAll(async () => {
    root = await createTmpDir("ndx-e2e-pr-md-tree-");
    projectDir = join(root, "project");
    await mkdir(projectDir, { recursive: true });

    // A folder-tree PRD, written by rex's own serializer so the fixture is a
    // real tree rather than this test's idea of one.
    const { serializeFolderTree } = await import("../../packages/rex/dist/public.js");
    const treeRoot = join(projectDir, ".rex", "prd_tree");
    await mkdir(treeRoot, { recursive: true });
    await mkdir(join(projectDir, ".sourcevision"), { recursive: true });

    const epic = (tasks) => [
      {
        id: "epic-auth",
        title: "Auth System",
        level: "epic",
        status: "in_progress",
        children: [
          {
            id: "feat-login",
            title: "Login Flow",
            level: "feature",
            status: "in_progress",
            children: tasks,
          },
        ],
      },
    ];

    // main: nothing finished yet.
    await serializeFolderTree(
      epic([
        { id: "task-jwt", title: "Implement JWT tokens", level: "task", status: "pending" },
      ]),
      treeRoot,
    );

    git(projectDir, ["init", "-b", "main"]);
    git(projectDir, ["config", "user.email", "test@example.com"]);
    git(projectDir, ["config", "user.name", "Test User"]);
    git(projectDir, ["add", "."]);
    git(projectDir, ["commit", "-m", "PRD on main"]);

    // The branch finishes it.
    git(projectDir, ["checkout", "-b", "feature/jwt"]);
    await serializeFolderTree(
      epic([
        {
          id: "task-jwt",
          title: "Implement JWT tokens",
          level: "task",
          status: "completed",
          completedAt: "2026-01-15T10:00:00.000Z",
        },
      ]),
      treeRoot,
    );
    git(projectDir, ["add", "."]);
    git(projectDir, ["commit", "-m", "complete JWT task"]);

    const decoy = await decoyRexDir(root);
    decoyBin = decoy.binDir;
    decoyMarker = decoy.marker;
    runPrMarkdown();

    markdown = await readFile(join(projectDir, ".sourcevision", "pr-markdown.md"), "utf-8");
  });

  /** Run `sv pr-markdown` with a decoy rex first on PATH. */
  function runPrMarkdown() {
    run(["sv", "pr-markdown", "."], {
      cwd: projectDir,
      env: {
        ...process.env,
        PATH: `${decoyBin}${process.platform === "win32" ? ";" : ":"}${process.env.PATH}`,
      },
    });
  }

  afterAll(async () => {
    if (root) await removeTmpDir(root);
  });

  it("answers with this install's rex, never a decoy rex first on PATH", () => {
    expect(existsSync(decoyMarker)).toBe(false);
    expect(markdown).not.toContain("Decoy task");
    expect(markdown).toContain("Implement JWT tokens");
  });

  it("names the work the branch completed", () => {
    // The defect: this section rendered "No completed work items on this
    // branch." on every folder-tree project.
    expect(markdown).toContain("## Completed Work");
    expect(markdown).not.toContain("No completed work items on this branch.");
    expect(markdown).toContain("Implement JWT tokens");
  });

  it("carries the hierarchy the item sits in", () => {
    expect(markdown).toContain("Auth System");
    expect(markdown).toContain("Login Flow");
  });

  it("reports the branch it was generated for", () => {
    expect(markdown).toContain("`feature/jwt`");
    expect(markdown).toContain("`main`");
  });

  it("counts only what this branch finished", () => {
    expect(markdown).toContain("**Completed items:** 1");
  });

  it("never reads the legacy .rex/prd.md", async () => {
    // The fixture has no prd.md at all, so the assertions above already prove
    // the folder tree was the source. This makes the requirement explicit:
    // a reintroduced prd.md must not become the source again.
    await writeFile(
      join(projectDir, ".rex", "prd.md"),
      "---\nschema: rex/v1\ntitle: Decoy\n---\n\n# Decoy PRD\n",
      "utf-8",
    );

    runPrMarkdown();

    const regenerated = await readFile(
      join(projectDir, ".sourcevision", "pr-markdown.md"),
      "utf-8",
    );
    expect(regenerated).toContain("Implement JWT tokens");
    expect(regenerated).not.toContain("Decoy");
  });
});
