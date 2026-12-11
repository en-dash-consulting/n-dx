import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { offerSandboxOff, type SandboxOfferDeps } from "../../../src/cli/sandbox-offer.js";
import { writeSandboxMode } from "../../../src/prd/llm-gateway.js";
import type { SandboxPosture } from "../../../src/guard/index.js";

const unavailable: SandboxPosture = {
  state: "unavailable", backend: "none", network: "none", source: "default", reason: "no sandbox backend for win32",
};
const applies = { unattended: true, gateApplies: true, nonInteractive: false };

const made: string[] = [];
function project(): string {
  const dir = mkdtempSync(join(tmpdir(), "hench-sbx-offer-"));
  made.push(dir);
  return dir;
}
afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

function deps(dir: string, answer: boolean, over: SandboxOfferDeps = {}) {
  const lines: string[] = [];
  const prompt = vi.fn(async () => answer);
  const all: SandboxOfferDeps = {
    posture: unavailable,
    isTTY: true,
    inCI: false,
    prompt,
    print: (line) => lines.push(line),
    // Not a git repository: nothing tracks the file, and no git is spawned.
    write: (d, mode) => writeSandboxMode(d, mode, { isLocalConfigTracked: () => false }),
    locate: (d) => ({
      localFile: join(d, ".n-dx.local.json"),
      fileExists: existsSync(join(d, ".n-dx.local.json")),
      tracked: false,
      snippet: '"sandbox": { "mode": "off" }',
      command: "ndx config sandbox.mode off .",
      env: "NDX_SANDBOX=off",
    }),
    ...over,
  };
  return { all, lines, prompt, file: join(dir, ".n-dx.local.json") };
}

describe("offerSandboxOff", () => {
  it("says which file it writes, creates it on yes, and says how to undo", async () => {
    const dir = project();
    const d = deps(dir, true);
    expect(await offerSandboxOff(dir, applies, d.all)).toBe("off");
    expect(d.lines[0]).toContain("no sandbox backend for win32");
    expect(d.lines[0]).toContain(`${d.file} (the file will be created)`);
    expect(d.lines[0]).toContain("full user permissions");
    expect(JSON.parse(readFileSync(d.file, "utf-8"))).toEqual({ sandbox: { mode: "off" } });
    expect(d.lines[1]).toContain(`Created ${d.file}`);
    expect(d.lines[1]).toContain("ndx config sandbox.mode on .");
  });

  it("keeps what the file already holds", async () => {
    const dir = project();
    const d = deps(dir, true);
    writeFileSync(d.file, JSON.stringify({ web: { auth: false }, sandbox: { network: "allow" } }));
    expect(await offerSandboxOff(dir, applies, d.all)).toBe("off");
    expect(JSON.parse(readFileSync(d.file, "utf-8"))).toEqual({
      web: { auth: false }, sandbox: { network: "allow", mode: "off" },
    });
    expect(d.lines[1]).toContain(`Updated ${d.file}`);
  });

  it("writes nothing on no", async () => {
    const dir = project();
    const d = deps(dir, false);
    expect(await offerSandboxOff(dir, applies, d.all)).toBe("left");
    expect(existsSync(d.file)).toBe(false);
  });

  it.each([
    ["an attended run", { ...applies, unattended: false }, {}],
    ["a vendor the gate does not apply to", { ...applies, gateApplies: false }, {}],
    ["--yes, --dry-run or JSON output", { ...applies, nonInteractive: true }, {}],
    ["no terminal", applies, { isTTY: false }],
    ["CI", applies, { inCI: true }],
    ["a usable sandbox", applies, { posture: { ...unavailable, state: "confined" as const } }],
  ])("does not ask for %s", async (_name, options, over) => {
    const dir = project();
    const d = deps(dir, true, over);
    expect(await offerSandboxOff(dir, options, d.all)).toBe("left");
    expect(d.prompt).not.toHaveBeenCalled();
    expect(existsSync(d.file)).toBe(false);
  });

  it("does not ask when git tracks the local file", async () => {
    const dir = project();
    const d = deps(dir, true);
    const locate = d.all.locate!;
    d.all.locate = (p) => ({ ...locate(p), tracked: true });
    expect(await offerSandboxOff(dir, applies, d.all)).toBe("left");
    expect(d.prompt).not.toHaveBeenCalled();
  });

  it("reports a failed write and leaves the gate to stop the run", async () => {
    const dir = project();
    const d = deps(dir, true, { write: () => { throw new Error("a run holds the config"); } });
    expect(await offerSandboxOff(dir, applies, d.all)).toBe("left");
    expect(d.lines.at(-1)).toBe("The setting was not written: a run holds the config");
  });
});
