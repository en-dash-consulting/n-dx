/**
 * The hub's atomic writes survive another process reading the file they replace.
 *
 * On Windows a rename cannot replace a file another handle has open: it fails
 * with EPERM. `hub.pid` is read by every `ndx start`, `ndx hub status` and MCP
 * shim, and the `ndx start` that spawns a hub reads it every 200ms until the
 * hub answers. The hub writes `hub.pid` once it is listening, and a throw there
 * ends `startHub`: on Windows CI the hub `ndx start` spawned to replace an older
 * one died that way, twice, after the older hub had been stopped, and nothing
 * served the port ("n-dx hub did not start on port … within 15000ms: the
 * recorded hub (PID …) is not running").
 *
 * A reader process here opens the file every few milliseconds, which made
 * between one rename in twenty and over half of them fail on a Windows
 * machine; two hundred writes do not get through without the retry in
 * `replaceFileSync`. POSIX lets a rename replace an open file, so there the
 * test has nothing to show.
 *
 * @see packages/web/src/hub/registry.ts — replaceFileSync
 * @see tests/e2e/cli-start-stale-hub.test.js — the CI failure this guards
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { removeTempDir } from "../helpers/temp-dir.js";
import { emptyRegistry, hubPidPath, registryPath, saveRegistry, writeHubPidFile } from "../../src/hub/index.js";

/** Reads `argv[1]` until killed, pausing a random 0–10ms between reads; prints "ready" after its first. */
const READER = `
const { readFileSync } = require("node:fs");
const path = process.argv[1];
let first = true;
for (;;) {
  try { readFileSync(path, "utf-8"); } catch {}
  if (first) { first = false; process.stdout.write("ready\\n"); }
  const until = process.hrtime.bigint() + BigInt(Math.floor(Math.random() * 10e6));
  while (process.hrtime.bigint() < until);
}
`;

const WRITES = 200;

let home: string;
let reader: ChildProcess | null = null;

/** Start the reader on `path` and wait until it has read it once. */
async function startReader(path: string): Promise<void> {
  const child = spawn(process.execPath, ["-e", READER, path], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
  reader = child;
  await new Promise<void>((resolve, reject) => {
    child.stdout?.once("data", () => resolve());
    child.once("exit", (code) => reject(new Error(`the reader exited (${code}) before reading`)));
  });
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "ndx-hub-shared-read-"));
});

afterEach(async () => {
  if (reader && reader.exitCode === null) {
    const exited = new Promise((resolve) => reader?.once("exit", resolve));
    reader.kill();
    await exited;
  }
  reader = null;
  await removeTempDir(home);
});

describe.skipIf(process.platform !== "win32")("hub files replaced while another process reads them (Windows)", () => {
  it("writes hub.pid every time while it is being read, as a starting hub's is by ndx start", async () => {
    const path = hubPidPath(home);
    writeHubPidFile(path, { pid: 1, port: 3117, startedAt: "" });
    await startReader(path);
    for (let pid = 2; pid < WRITES + 2; pid++) writeHubPidFile(path, { pid, port: 3117, startedAt: "" });
    expect(JSON.parse(readFileSync(path, "utf-8")).pid).toBe(WRITES + 1);
  }, 60_000);

  it("saves hub.json every time while it is being read", async () => {
    const path = registryPath(home);
    saveRegistry(path, emptyRegistry());
    await startReader(path);
    for (let i = 0; i < WRITES; i++) saveRegistry(path, emptyRegistry());
    expect(JSON.parse(readFileSync(path, "utf-8"))).toEqual(emptyRegistry());
  }, 60_000);
});
