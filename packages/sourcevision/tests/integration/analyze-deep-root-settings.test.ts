/**
 * `sv analyze --deep` runs each sub-package's analysis through a nested
 * `cmdAnalyze`, which re-points the process-wide settings (LLM config, project
 * dir, judgment/rerun/rule caches, Jev request byte ceiling) at the
 * sub-package. The root's phases must run with the root's settings again.
 *
 * The setters are wrapped to record their last argument, and the root's
 * inventory phase snapshots those values when it starts. Invented fixture,
 * `--fast`, so nothing leaves the machine.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const last = vi.hoisted(() => ({} as Record<string, unknown>));
const atInventory = vi.hoisted(() => new Map<string, Record<string, unknown>>());

vi.mock("../../src/analyzers/jev-split.js", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../src/analyzers/jev-split.js")>();
  return { ...mod, setJevRequestByteCeiling: (b: number | undefined) => { last.ceiling = b; mod.setJevRequestByteCeiling(b); } };
});
vi.mock("../../src/analyzers/claude-client.js", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../src/analyzers/claude-client.js")>();
  return {
    ...mod,
    setLLMConfig: (c: Parameters<typeof mod.setLLMConfig>[0]) => { last.llmConfig = c; mod.setLLMConfig(c); },
    setProjectDir: (d: string) => { last.projectDir = d; mod.setProjectDir(d); },
  };
});
vi.mock("@n-dx/llm-client", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@n-dx/llm-client")>();
  return { ...mod, configureJudgmentCache: (o: { svDir: string } | undefined) => { last.judgmentCache = o?.svDir; mod.configureJudgmentCache(o); } };
});
vi.mock("../../src/analyzers/rerun-judge.js", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../src/analyzers/rerun-judge.js")>();
  return { ...mod, configureRerunLog: (o: { svDir: string } | undefined) => { last.rerunLog = o?.svDir; mod.configureRerunLog(o); } };
});
vi.mock("../../src/analyzers/declared-rules.js", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../src/analyzers/declared-rules.js")>();
  return { ...mod, configureRuleCache: (o: { svDir: string } | undefined) => { last.ruleCache = o?.svDir; mod.configureRuleCache(o); } };
});
vi.mock("../../src/analyzers/inventory.js", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../src/analyzers/inventory.js")>();
  return {
    ...mod,
    analyzeInventory: (dir: string, ...rest: unknown[]) => {
      atInventory.set(resolve(dir), { ...last });
      return (mod.analyzeInventory as (...a: unknown[]) => unknown)(dir, ...rest);
    },
  };
});

import { cmdAnalyze } from "../../src/cli/commands/analyze.js";
import { setStaticOnly } from "../../src/analyzers/claude-client.js";

let root: string | undefined;
afterEach(() => {
  setStaticOnly(false);
  if (root) rmSync(root, { recursive: true, force: true });
  root = undefined;
});

function write(base: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(base, path)), { recursive: true });
    writeFileSync(join(base, path), text);
  }
}

describe("sv analyze --deep", () => {
  it("runs the root's phases with the root's settings, not the last sub-package's", async () => {
    root = mkdtempSync(join(tmpdir(), "sv-deep-root-settings-"));
    const sub = join(root, "packages", "a");
    write(root, {
      "package.json": JSON.stringify({ name: "deep-root", version: "1.0.0" }),
      ".n-dx.json": JSON.stringify({
        llm: { vendor: "claude", claude: { model: "root-model" } },
        sourcevision: { jev: { requestByteCeiling: 65536 } },
      }),
      "src/index.ts": 'import { a } from "./a.js";\nexport default a;\n',
      "src/a.ts": "export const a = 1;\n",
    });
    write(sub, {
      "package.json": JSON.stringify({ name: "a", version: "1.0.0" }),
      "src/index.ts": 'import { b } from "./b.js";\nexport default b;\n',
      "src/b.ts": "export const b = 2;\n",
    });
    // The sub-package has its own analysis, so --deep finds it.
    await cmdAnalyze(sub, ["--fast"]);

    await cmdAnalyze(root, ["--deep", "--fast"]);

    const subSettings = atInventory.get(resolve(sub));
    const rootSettings = atInventory.get(resolve(root));
    expect(subSettings?.ceiling).toBeUndefined();
    expect(rootSettings).toMatchObject({
      ceiling: 65536,
      projectDir: resolve(root),
      judgmentCache: join(resolve(root), ".sourcevision"),
      rerunLog: join(resolve(root), ".sourcevision"),
      ruleCache: join(resolve(root), ".sourcevision"),
    });
    expect(rootSettings?.llmConfig).toMatchObject({ claude: { model: "root-model" } });
    expect(subSettings?.llmConfig).not.toMatchObject({ claude: { model: "root-model" } });

    // The root's run record covers the root's own run, started after the
    // last sub-package's ended, not that sub-package's run with the root's
    // phases added on top.
    const lastAnalysis = (dir: string) =>
      JSON.parse(readFileSync(join(dir, ".sourcevision", "manifest.json"), "utf-8")).lastAnalysis as { at: string; durationMs: number };
    const subRun = lastAnalysis(sub);
    const rootRun = lastAnalysis(root);
    expect(Date.parse(rootRun.at)).toBeGreaterThanOrEqual(Date.parse(subRun.at) + subRun.durationMs);
  }, 120_000);
});
