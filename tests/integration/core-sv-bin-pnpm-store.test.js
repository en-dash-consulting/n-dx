/**
 * Core's `sourcevision` / `sv` bin reads the PRD under pnpm's store.
 *
 * pnpm keeps each package in a store folder of its own, with only its own
 * dependencies beside it. Sourcevision does not depend on rex, so no rex sits
 * beside it there; the only rex of the install is core's dependency, which
 * sourcevision reaches through the launcher variables (`NDX_CLI_PATH`,
 * `N_DX_CLI_PATH`) naming core's `cli.js`. `bin/sourcevision.js` must set
 * them itself, over any inherited value. npm's flat layout and the monorepo
 * put rex beside sourcevision, so only a store-style layout tests this.
 *
 * The layout copies core and sourcevision (a link would resolve back into the
 * monorepo, where rex is beside sourcevision) and links rex, llm-client and
 * sourcevision's own dependencies from the workspace.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { hermeticEnv } from "../hermetic-harness.mjs";
import { removeTempDirSync } from "../temp-dir.mjs";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const PACKAGES = join(REPO_ROOT, "packages");
const REX_CLI = join(PACKAGES, "rex", "dist", "cli", "index.js");
const MISSING_REX ="No rex CLI in this install";

let root;
let project;

function link(target, path) {
  mkdirSync(dirname(path), { recursive: true });
  symlinkSync(target, path, process.platform === "win32" ? "junction" : "dir");
}

/** `<store>/.pnpm/<name>/node_modules/@n-dx/<pkg>`, as pnpm lays a package out. */
function storeDir(pkg) {
  return join(root, "node_modules", ".pnpm", `@n-dx+${pkg}@0.0.0`, "node_modules", "@n-dx", pkg);
}

function buildStore() {
  const core = storeDir("core");
  cpSync(join(PACKAGES, "core"), core, {
    recursive: true,
    filter: (src) => basename(src) !== "node_modules",
  });

  const sv = storeDir("sourcevision");
  mkdirSync(sv, { recursive: true });
  cpSync(join(PACKAGES, "sourcevision", "package.json"), join(sv, "package.json"));
  cpSync(join(PACKAGES, "sourcevision", "dist"), join(sv, "dist"), { recursive: true });
  link(join(PACKAGES, "sourcevision", "node_modules"), join(sv, "node_modules"));

  // Core's dependencies sit beside it; rex is reachable only from here.
  const coreDeps = dirname(core);
  link(sv, join(coreDeps, "sourcevision"));
  link(join(PACKAGES, "rex"), join(coreDeps, "rex"));
  link(join(PACKAGES, "llm-client"), join(coreDeps, "llm-client"));
  return core;
}

function git(...args) {
  return execFileSync("git", ["-C", project, ...args], { encoding: "utf8", stdio: "pipe" });
}

function commit(message) {
  git("add", "-A");
  git("-c", "user.email=t@example.com", "-c", "user.name=t", "-c", "commit.gpgsign=false", "commit", "-qm", message);
}

function rex(...args) {
  return execFileSync(process.execPath, [REX_CLI, ...args, project], {
    encoding: "utf8",
    stdio: "pipe",
    env: hermeticEnv(process.env),
  });
}

function addItem(...args) {
  return JSON.parse(rex("add", ...args, "--format=json")).id;
}

/** A PRD with a pending task on main that the feature branch completes. */
function buildProject() {
  git("init", "-q", "-b", "main");
  rex("init");
  const epic = addItem("epic", "--title=Store Epic");
  const feature = addItem("feature", "--title=Store Feature", `--parent=${epic}`);
  const task = addItem("task", "--title=Read the PRD under the store", `--parent=${feature}`);
  mkdirSync(join(project, ".sourcevision"), { recursive: true });
  commit("base");
  git("checkout", "-q", "-b", "feature/store");
  rex("update", task, "--status=completed");
  commit("complete the task");
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "ndx-sv-store-")));
  project = join(root, "project");
  mkdirSync(project);
});

afterEach(() => {
  removeTempDirSync(root);
});

describe("core's sourcevision bin in a pnpm store-style layout", () => {
  it("reads the PRD with core's rex, whatever launcher it inherited", () => {
    const core = buildStore();
    buildProject();
    // A foreign launcher: the monorepo's core, whose sourcevision is not this one.
    const foreign = join(PACKAGES, "core", "cli.js");

    const result = spawnSync(process.execPath, [join(core, "bin", "sourcevision.js"), "pr-markdown", project], {
      cwd: project,
      encoding: "utf8",
      timeout: 60_000,
      env: hermeticEnv({ ...process.env, NDX_CLI_PATH: foreign, N_DX_CLI_PATH: foreign }),
    });

    const output = `${result.stdout}\n${result.stderr}`;
    expect(output).not.toContain(MISSING_REX);
    expect(result.status, output).toBe(0);
    const markdown = readFileSync(join(project, ".sourcevision", "pr-markdown.md"), "utf8");
    expect(markdown).toContain("Store Epic");
    expect(markdown).toContain("Read the PRD under the store");
  });
});
