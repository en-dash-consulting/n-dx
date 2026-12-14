/**
 * Sourcevision reads the PRD with its own install's rex, never the `rex` PATH
 * finds first. A decoy `rex` first on PATH must not run: it would be another
 * checkout's or a global install's rex, whose start-up (an update check, for
 * one) a static run has not agreed to. Needs the workspace rex built, as the
 * root e2e suites do.
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { readPRDViaRex } from "../../src/analyzers/branch-work-collector.js";
import { resolveRexCli } from "../../src/analyzers/rex-cli.js";

const WORKSPACE_REX = resolve(import.meta.dirname, "../../../rex/dist/cli/index.js");

let dirs: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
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
