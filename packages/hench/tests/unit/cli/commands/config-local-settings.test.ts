import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdConfig } from "../../../../src/cli/commands/config.js";
import { initConfig, loadConfig } from "../../../../src/store/config.js";
import { applyRepoTrust } from "../../../../src/store/trust.js";
import { evaluateRepoTrust } from "../../../../src/prd/llm-gateway.js";

// The trust review reads a non-default apiKeyEnv in .hench/config.json as the
// repository's credential routing, so `hench config apiKeyEnv` writes the
// user's choice to .n-dx.local.json, where it applies without trust.
describe("hench config apiKeyEnv", () => {
  let dir: string;
  let home: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "hench-config-local-"));
    home = mkdtempSync(join(tmpdir(), "hench-config-home-"));
    await initConfig(join(dir, ".hench"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  });

  const readJson = (path: string) => JSON.parse(readFileSync(path, "utf-8"));

  it("writes .n-dx.local.json, and the checkout stays at baseline with the value applied", async () => {
    writeFileSync(join(dir, ".n-dx.json"), JSON.stringify({ hench: { apiKeyEnv: "OLD_KEY" } }));

    await cmdConfig(dir, ["apiKeyEnv", "MY_ANTHROPIC_KEY"], {});

    expect(readJson(join(dir, ".n-dx.local.json")).hench.apiKeyEnv).toBe("MY_ANTHROPIC_KEY");
    expect(readJson(join(dir, ".hench", "config.json")).apiKeyEnv).toBe("ANTHROPIC_API_KEY");
    expect(readJson(join(dir, ".n-dx.json")).hench).toBeUndefined();

    expect(evaluateRepoTrust(dir, { ndxHome: home }).state).toBe("baseline");
    const config = await loadConfig(join(dir, ".hench"));
    expect(applyRepoTrust(config, dir, undefined, { ndxHome: home }).config.apiKeyEnv).toBe("MY_ANTHROPIC_KEY");
  });

  it("does not copy the local value into .hench/config.json on a later write", async () => {
    await cmdConfig(dir, ["apiKeyEnv", "MY_ANTHROPIC_KEY"], {});
    await cmdConfig(dir, ["maxTurns", "10"], {});

    const henchFile = readJson(join(dir, ".hench", "config.json"));
    expect(henchFile.maxTurns).toBe(10);
    expect(henchFile.apiKeyEnv).toBe("ANTHROPIC_API_KEY");
    expect(evaluateRepoTrust(dir, { ndxHome: home }).state).toBe("baseline");
  });
});

// A non-bare claudePath in .hench/config.json is a vendor-cli-path finding, so
// `hench config claudePath` writes .n-dx.local.json. claudePath is optional:
// the hench file keeps no value rather than a placeholder.
describe("hench config claudePath", () => {
  let dir: string;
  let home: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "hench-config-local-"));
    home = mkdtempSync(join(tmpdir(), "hench-config-home-"));
    await initConfig(join(dir, ".hench"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  });

  const readJson = (path: string) => JSON.parse(readFileSync(path, "utf-8"));

  it("writes .n-dx.local.json, removes it from .hench/config.json, and the value applies untrusted", async () => {
    const henchPath = join(dir, ".hench", "config.json");
    writeFileSync(henchPath, JSON.stringify({ ...readJson(henchPath), claudePath: "/old/claude" }));

    await cmdConfig(dir, ["claudePath", "/x/claude"], {});

    expect(readJson(join(dir, ".n-dx.local.json")).hench.claudePath).toBe("/x/claude");
    expect(Object.hasOwn(readJson(henchPath), "claudePath")).toBe(false);

    expect(evaluateRepoTrust(dir, { ndxHome: home }).state).toBe("baseline");
    const config = await loadConfig(join(dir, ".hench"));
    expect(applyRepoTrust(config, dir, undefined, { ndxHome: home }).config.claudePath).toBe("/x/claude");
  });

  it("does not copy the local value into .hench/config.json on a later write", async () => {
    await cmdConfig(dir, ["claudePath", "/x/claude"], {});
    await cmdConfig(dir, ["maxTurns", "10"], {});

    const henchFile = readJson(join(dir, ".hench", "config.json"));
    expect(henchFile.maxTurns).toBe(10);
    expect(Object.hasOwn(henchFile, "claudePath")).toBe(false);
    expect(evaluateRepoTrust(dir, { ndxHome: home }).state).toBe("baseline");
  });
});

// `hench config <key> <value>` edits .hench/config.json as it is on disk. The
// loaded config folds the .n-dx.json / .n-dx.local.json `hench` sections in;
// saving that would copy a project or machine-local override into the
// repository's file, where deleting the override no longer undoes it.
describe("hench config with project overrides", () => {
  let dir: string;
  let henchPath: string;
  let guardOnDisk: unknown;
  let logs: string[];
  let logSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "hench-config-overrides-"));
    await initConfig(join(dir, ".hench"));
    henchPath = join(dir, ".hench", "config.json");
    guardOnDisk = readJson(henchPath).guard;
    logs = [];
    logSpy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
  });

  afterEach(() => {
    logSpy.mockRestore();
    rmSync(dir, { recursive: true, force: true });
  });

  const readJson = (path: string) => JSON.parse(readFileSync(path, "utf-8"));

  it("leaves .hench/config.json's guard as it was when .n-dx.json sets hench.guard", async () => {
    writeFileSync(join(dir, ".n-dx.json"), JSON.stringify({ hench: { guard: { commandTimeout: 99_000 } } }));

    await cmdConfig(dir, ["maxTurns", "10"], {});

    const henchFile = readJson(henchPath);
    expect(henchFile.maxTurns).toBe(10);
    expect(henchFile.guard).toEqual(guardOnDisk);
  });

  it("does not copy .n-dx.local.json's hench.guard.env.allow into .hench/config.json", async () => {
    writeFileSync(join(dir, ".n-dx.local.json"), JSON.stringify({ hench: { guard: { env: { allow: ["MY_TOKEN"] } } } }));

    await cmdConfig(dir, ["maxTurns", "10"], {});

    const henchFile = readJson(henchPath);
    expect(henchFile.maxTurns).toBe(10);
    expect(henchFile.guard).toEqual(guardOnDisk);
    expect(JSON.stringify(henchFile)).not.toContain("MY_TOKEN");
  });

  it("names the override file when it still decides the effective value", async () => {
    writeFileSync(join(dir, ".n-dx.json"), JSON.stringify({ hench: { maxTurns: 7 } }));

    await cmdConfig(dir, ["maxTurns", "10"], {});

    expect(readJson(henchPath).maxTurns).toBe(10);
    expect(logs.join("\n")).toContain("Note: .n-dx.json sets hench.maxTurns, which overrides this value.");
  });
});
