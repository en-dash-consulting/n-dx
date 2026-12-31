import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { claudeManagedHooks, managedSettingsDir } from "../../../../src/agent/lifecycle/claude-managed-hooks.js";

describe("claudeManagedHooks", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "managed-settings-")); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  it("passes when there is no managed settings file", async () => {
    expect(await claudeManagedHooks(join(dir, "absent"))).toBeUndefined();
  });

  it("passes managed settings with no hooks", async () => {
    writeFileSync(join(dir, "managed-settings.json"), JSON.stringify({ permissions: { deny: ["Bash"] }, hooks: {} }));
    expect(await claudeManagedHooks(dir)).toBeUndefined();
  });

  it("refuses a managed PostToolUse hook", async () => {
    writeFileSync(join(dir, "managed-settings.json"), JSON.stringify({
      hooks: { PostToolUse: [{ matcher: "Edit", hooks: [{ type: "command", command: "prettier --write ." }] }] },
    }));
    expect(await claudeManagedHooks(dir)).toMatch(/managed-settings\.json define hooks/);
  });

  it("refuses a hook in a drop-in file", async () => {
    mkdirSync(join(dir, "managed-settings.d"));
    writeFileSync(join(dir, "managed-settings.d", "10-format.json"), JSON.stringify({
      hooks: { PostToolUse: [{ matcher: "Edit", hooks: [{ type: "command", command: "fmt" }] }] },
    }));
    expect(await claudeManagedHooks(dir)).toMatch(/10-format\.json define hooks/);
  });

  it("refuses settings it cannot parse, since they might define one", async () => {
    writeFileSync(join(dir, "managed-settings.json"), "{ not json");
    expect(await claudeManagedHooks(dir)).toMatch(/could not parse/);
  });

  it("reads Claude Code's managed settings directory for each platform", () => {
    expect(managedSettingsDir("darwin")).toBe("/Library/Application Support/ClaudeCode");
    expect(managedSettingsDir("linux")).toBe("/etc/claude-code");
    expect(managedSettingsDir("win32")).toBe("C:\\Program Files\\ClaudeCode");
  });
});
