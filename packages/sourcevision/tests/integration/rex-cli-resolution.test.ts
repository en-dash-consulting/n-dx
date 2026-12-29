/**
 * Sourcevision reads the PRD with its own install's rex, never the `rex` PATH
 * finds first. A decoy `rex` first on PATH must not run: it would be another
 * checkout's or a global install's rex, whose start-up (an update check, for
 * one) a static run has not agreed to. Needs the workspace rex built, as the
 * root e2e suites do.
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

import { readPRDFromInstalledRex, readPRDViaRex } from "../../src/analyzers/branch-work-collector.js";
import { resolveRexCli } from "../../src/analyzers/rex-cli.js";
import { removeTempDirSync } from "../../../../tests/temp-dir.mjs";

const WORKSPACE_REX = resolve(import.meta.dirname, "../../../rex/dist/cli/index.js");

let dirs: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of dirs) removeTempDirSync(dir);
  dirs = [];
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

/** A `rex` on PATH that records that it ran, and prints a PRD sourcevision would accept. */
function writeDecoyRex(binDir: string, marker: string): void {
  const prd = '{"items":[{"id":"decoy","title":"decoy","status":"completed","level":"task"}]}';
  if (process.platform === "win32") {
    writeFileSync(join(binDir, "rex.cmd"), `@echo off\r\necho ran > "${marker}"\r\necho ${prd}\r\n`);
    return;
  }
  writeFileSync(join(binDir, "rex"), `#!/bin/sh\necho ran > '${marker}'\necho '${prd}'\n`);
  chmodSync(join(binDir, "rex"), 0o755);
}

describe("rex CLI resolution", () => {
  it("resolves the workspace rex beside this package", () => {
    expect(resolveRexCli()).toBe(WORKSPACE_REX);
  });

  it("does not execute a decoy rex first on PATH", () => {
    const project = tempDir("sv-rex-decoy-project-");
    const binDir = tempDir("sv-rex-decoy-bin-");
    const marker = join(binDir, "decoy-ran");
    writeDecoyRex(binDir, marker);
    execFileSync(process.execPath, [WORKSPACE_REX, "init", project], { stdio: "pipe" });
    vi.stubEnv("PATH", `${binDir}${delimiter}${process.env.PATH ?? ""}`);

    const prd = readPRDViaRex(project);

    expect(existsSync(marker)).toBe(false);
    expect(prd?.items).toEqual([]);
  }, 60_000);
});

/**
 * A PRD larger than `execFileSync`'s default 1 MiB stdout buffer. Past it the
 * child is killed with `ENOBUFS`, which the collector cannot tell from "no
 * PRD": an empty Completed Work section on exactly the large projects the
 * report is for (n-dx's own PRD serialises to 3.2 MiB). A stand-in rex, placed
 * where `resolveRexCli` looks beside this package, prints the oversized tree.
 */
describe("readPRDFromInstalledRex on output over 1 MiB", () => {
  it("parses the whole tree", () => {
    const root = tempDir("sv-rex-big-");
    const project = tempDir("sv-rex-big-project-");
    const ballast = "x".repeat(4096);
    const tree = {
      items: [
        { id: "task-real", title: "Task in a large PRD", level: "task", status: "completed" },
        ...Array.from({ length: 400 }, (_, i) => ({
          id: `pad-${i}`,
          title: `Padding ${i}`,
          level: "task",
          status: "pending",
          description: ballast,
        })),
      ],
    };
    const treeJson = JSON.stringify(tree);
    expect(Buffer.byteLength(treeJson, "utf-8")).toBeGreaterThan(1024 * 1024);

    const treePath = join(root, "tree.json");
    writeFileSync(treePath, treeJson);
    const rexCli = join(root, "rex", "dist", "cli", "index.js");
    mkdirSync(join(rexCli, ".."), { recursive: true });
    writeFileSync(
      rexCli,
      `process.stdout.write(require("node:fs").readFileSync(${JSON.stringify(treePath)}, "utf-8"));\n`,
    );
    vi.stubEnv("PATH", "");

    const prd = readPRDFromInstalledRex(project, {
      moduleUrl: pathToFileURL(join(root, "sourcevision", "dist", "analyzers", "rex-cli.js")).href,
      env: {},
    });

    expect(prd?.items).toHaveLength(401);
    expect(prd?.items[0]).toMatchObject({ id: "task-real", title: "Task in a large PRD" });
  }, 60_000);
});
