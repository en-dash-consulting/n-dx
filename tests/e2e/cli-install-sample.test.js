/**
 * `ndx install-sample` / `destroy-sample` write the sample PRD items in the
 * layout the project has: a change with two tasks on a v2 tree (and no
 * `prd_tree/`), the hand-written epic tree on a v1 one.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { createTmpDir, removeTmpDir, run, runFail, setupRexDir } from "./e2e-helpers.js";

const V2_FIXTURE = join(import.meta.dirname, "../../packages/rex/tests/fixtures/v2-tree");

/** Every `.md` file under `dir`, relative, recursively. */
async function mdFiles(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile() && entry.name.endsWith(".md")) out.push(join(entry.parentPath, entry.name));
  }
  return out;
}

async function titlesIn(dir) {
  const titles = [];
  for (const file of await mdFiles(dir)) {
    const title = /^title: "?(.+?)"?$/m.exec(await readFile(file, "utf8"))?.[1];
    if (title) titles.push(title);
  }
  return titles;
}

describe("ndx install-sample / destroy-sample", () => {
  let dir;

  beforeEach(async () => {
    dir = await createTmpDir("ndx-install-sample-");
  });
  afterEach(async () => {
    await removeTmpDir(dir);
  });

  it("v2: adds a change with two tasks, creates no prd_tree/, and destroy removes them", async () => {
    const rexDir = join(dir, ".rex");
    await mkdir(rexDir, { recursive: true });
    await writeFile(join(rexDir, "config.json"), JSON.stringify({ schema: "rex/v2", project: "p", adapter: "file", sourcevision: "auto" }));
    await cp(V2_FIXTURE, rexDir, { recursive: true });
    const before = await titlesIn(join(rexDir, "changes"));

    run(["install-sample", dir]);

    expect(existsSync(join(rexDir, "prd_tree"))).toBe(false);
    expect(existsSync(join(dir, "sample-app", "app.js"))).toBe(true);
    const added = (await titlesIn(join(rexDir, "changes"))).filter((t) => !before.includes(t));
    expect(added.sort()).toEqual(["Add Dark Mode", "Fix Counter Bug", "Sample App Improvements"]);

    run(["destroy-sample", dir]);

    expect(existsSync(join(dir, "sample-app"))).toBe(false);
    expect(await titlesIn(join(rexDir, "changes"))).toEqual(before);
    expect(existsSync(join(rexDir, "changes", "inbox"))).toBe(false);
    expect(existsSync(join(rexDir, "prd_tree"))).toBe(false);
  });

  it("v2: destroy-sample fails naming the holder while the PRD lock is held, deleting nothing", async () => {
    const rexDir = join(dir, ".rex");
    await mkdir(rexDir, { recursive: true });
    await writeFile(join(rexDir, "config.json"), JSON.stringify({ schema: "rex/v2", project: "p", adapter: "file", sourcevision: "auto" }));
    await cp(V2_FIXTURE, rexDir, { recursive: true });
    run(["install-sample", dir]);
    const before = await titlesIn(join(rexDir, "changes"));

    await writeFile(join(rexDir, "prd.lock"), JSON.stringify({ pid: process.pid, token: "t", timestamp: new Date().toISOString() }));
    const failed = runFail(["destroy-sample", dir]);

    expect(failed.status).not.toBe(0);
    expect(failed.stderr).toContain(`Held by PID ${process.pid}`);
    expect(await titlesIn(join(rexDir, "changes"))).toEqual(before);
    expect(existsSync(join(dir, "sample-app"))).toBe(true);
  });

  it("v1: writes the epic tree under prd_tree/ and destroy removes it", async () => {
    await setupRexDir(dir);
    const tree = join(dir, ".rex", "prd_tree");
    await mkdir(tree, { recursive: true });

    run(["install-sample", dir]);

    expect(await titlesIn(tree)).toEqual(
      expect.arrayContaining(["Sample App Improvements", "Interactive Elements", "Fix Counter Bug", "Add Dark Mode"]),
    );
    expect(existsSync(join(dir, ".rex", "product"))).toBe(false);

    run(["destroy-sample", dir]);

    expect(await mdFiles(tree)).toEqual([]);
  });
  // `--help` used to be resolved as the target directory: the sample landed
  // in ./--help and the PRD items in ./--help/.rex.
  it.each(["install-sample", "destroy-sample"])("%s --help prints help and writes nothing", (command) => {
    const out = run([command, "--help"], { cwd: dir });

    expect(out).toContain(`ndx ${command}`);
    expect(out).toContain(`ndx ${command} [dir]`);
    expect(existsSync(join(dir, "--help"))).toBe(false);
    expect(existsSync(join(dir, "sample-app"))).toBe(false);
  });

  it.each(["install-sample", "destroy-sample"])("%s refuses an unknown flag rather than treat it as a directory", (command) => {
    const failed = runFail([command, "--frob", dir], { cwd: dir });

    expect(failed.status).not.toBe(0);
    expect(failed.stderr).toContain(`Unknown option for ndx ${command}: --frob`);
    expect(existsSync(join(dir, "--frob"))).toBe(false);
    expect(existsSync(join(dir, "sample-app"))).toBe(false);
  });
  describe("test gate command", () => {
    const SAMPLE_COMMAND = "node --test sample-app/app.test.mjs";
    const local = () => join(dir, ".n-dx.local.json");

    async function v2Project() {
      const rexDir = join(dir, ".rex");
      await mkdir(rexDir, { recursive: true });
      await writeFile(join(rexDir, "config.json"), JSON.stringify({ schema: "rex/v2", project: "p", adapter: "file", sourcevision: "auto" }));
      await cp(V2_FIXTURE, rexDir, { recursive: true });
    }

    // An unattended run (dashboard Start, --auto) on a project with no test
    // command used to fix the sample's bug and then fail the full test gate.
    it("sets the sample's test in the local config when the project has none, and destroy removes it", async () => {
      await v2Project();

      run(["install-sample", dir]);

      expect(JSON.parse(await readFile(local(), "utf8")).hench.fullTestCommand).toBe(SAMPLE_COMMAND);
      expect(existsSync(join(dir, "sample-app", "app.test.mjs"))).toBe(true);
      // The command passes on the sample as installed, counter bug and all.
      execFileSync(process.execPath, ["--test", "sample-app/app.test.mjs"], { cwd: dir, stdio: "pipe" });

      run(["destroy-sample", dir]);

      expect(existsSync(local())).toBe(false);
    });

    it("leaves a project that has its own test command alone", async () => {
      await v2Project();
      await writeFile(join(dir, "package.json"), JSON.stringify({ scripts: { test: "vitest run" } }));

      run(["install-sample", dir]);

      expect(existsSync(local())).toBe(false);
    });

    it("keeps the rest of the local config, and a command the user changed, on destroy", async () => {
      await v2Project();
      await writeFile(local(), JSON.stringify({ web: { port: 4000 } }));

      run(["install-sample", dir]);
      expect(JSON.parse(await readFile(local(), "utf8"))).toEqual({ web: { port: 4000 }, hench: { fullTestCommand: SAMPLE_COMMAND } });
      run(["destroy-sample", dir]);
      expect(JSON.parse(await readFile(local(), "utf8"))).toEqual({ web: { port: 4000 } });

      run(["install-sample", dir]);
      await writeFile(local(), JSON.stringify({ hench: { fullTestCommand: "npm test" } }));
      run(["destroy-sample", dir]);
      expect(JSON.parse(await readFile(local(), "utf8"))).toEqual({ hench: { fullTestCommand: "npm test" } });
    });
  });
});
