import { afterEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  isSandboxGateOutput,
  sandboxGateApplies,
  sandboxGateFor,
  sandboxGateHint,
  sandboxGateMessage,
  sandboxGateRefusal,
} from "../../../src/server/sandbox-gate.js";
import { writeSandboxMode } from "@n-dx/llm-client";

const on = { mode: "on" as const, toolNetwork: "none" as const, source: "default" as const };
const off = { mode: "off" as const, toolNetwork: "none" as const, source: "local-config" as const };
const none = { name: "none" as const, available: false, reason: "no sandbox backend for win32" };
const seatbelt = { name: "seatbelt" as const, available: true };
const untracked = { isLocalConfigTracked: () => false };

const made: string[] = [];
function project(): string {
  const dir = mkdtempSync(join(tmpdir(), "ndx-sbx-gate-"));
  made.push(dir);
  return dir;
}
afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("sandboxGateFor", () => {
  it("is null when a sandbox is usable or the user turned it off", () => {
    const dir = project();
    expect(sandboxGateFor(dir, { setting: on, backend: seatbelt, ...untracked })).toBeNull();
    expect(sandboxGateFor(dir, { setting: off, backend: none, ...untracked })).toBeNull();
  });

  it("names the file, whether it exists, the command and the reason", () => {
    const dir = project();
    const gate = sandboxGateFor(dir, { setting: on, backend: none, cli: "n-dx", ...untracked })!;
    expect(gate).toEqual({
      reason: "no sandbox backend for win32",
      localFile: join(dir, ".n-dx.local.json"),
      fileExists: false,
      tracked: false,
      snippet: '"sandbox": { "mode": "off" }',
      command: "n-dx config sandbox.mode off .",
      env: "NDX_SANDBOX=off",
    });
    writeFileSync(gate.localFile, "{}\n");
    expect(sandboxGateFor(dir, { setting: on, backend: none, ...untracked })!.fileExists).toBe(true);
  });

  it("builds a refusal that says where and how", () => {
    const dir = project();
    const gate = sandboxGateFor(dir, { setting: on, backend: none, ...untracked })!;
    const body = sandboxGateRefusal(gate);
    expect(body.sandboxGate).toBe(gate);
    expect(body.error).toBe(sandboxGateMessage(gate));
    expect(body.error).toContain("no sandbox backend for win32. Nothing was started.");
    expect(body.hint).toContain("ndx config sandbox.mode off .");
    expect(body.hint).toContain(`${gate.localFile} and creates that file`);
    expect(body.hint).toContain("full user permissions");
  });

  it("does not offer the write when git tracks the local file", () => {
    const dir = project();
    const gate = sandboxGateFor(dir, { setting: on, backend: none, isLocalConfigTracked: () => true })!;
    expect(gate.tracked).toBe(true);
    expect(sandboxGateHint(gate)).toContain("tracked by git");
    expect(sandboxGateHint(gate)).not.toContain("button");
  });
});

describe("sandboxGateApplies", () => {
  it("applies to the API loop and the Claude CLI, not to a CLI that confines itself", () => {
    expect(sandboxGateApplies("claude", "cli")).toBe(true);
    expect(sandboxGateApplies("codex", "api")).toBe(true);
    expect(sandboxGateApplies("codex", "cli")).toBe(false);
  });
});

describe("isSandboxGateOutput", () => {
  it("recognises hench's gate stop and nothing else", () => {
    expect(isSandboxGateOutput("Warning: x\nError [sandbox gate]: Unattended runs execute…\nTo proceed, choose one:")).toBe(true);
    expect(isSandboxGateOutput("Error [unexpected error]: something about a sandbox gate")).toBe(false);
  });
});

describe("writeSandboxMode", () => {
  it("creates the file, then keeps what it holds on the next write", () => {
    const dir = project();
    const file = join(dir, ".n-dx.local.json");
    expect(writeSandboxMode(dir, "off", untracked)).toEqual({ localFile: file, created: true });
    expect(JSON.parse(readFileSync(file, "utf-8"))).toEqual({ sandbox: { mode: "off" } });
    writeFileSync(file, JSON.stringify({ web: { auth: false }, sandbox: { mode: "off", network: "allow" } }));
    expect(writeSandboxMode(dir, "on", untracked).created).toBe(false);
    expect(JSON.parse(readFileSync(file, "utf-8"))).toEqual({ web: { auth: false }, sandbox: { mode: "on", network: "allow" } });
  });

  it("writes nothing when git tracks the file, or when it does not parse", () => {
    const dir = project();
    const file = join(dir, ".n-dx.local.json");
    expect(() => writeSandboxMode(dir, "off", { isLocalConfigTracked: () => true })).toThrow(/tracked by git/);
    expect(existsSync(file)).toBe(false);
    writeFileSync(file, "{ not json");
    expect(() => writeSandboxMode(dir, "off", untracked)).toThrow();
    expect(readFileSync(file, "utf-8")).toBe("{ not json");
  });
});
