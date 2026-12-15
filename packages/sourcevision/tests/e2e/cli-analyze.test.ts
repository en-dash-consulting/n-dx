import { describe, it, expect, afterEach, vi } from "vitest";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, cp, rm } from "node:fs/promises";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { validate, InventorySchema, ImportsSchema, ClassificationsSchema, ZonesSchema, ComponentsSchema, SdlcProfileSchema, OutboundSchema } from "../../src/schema/validate.js";
import { readAnalyzeProgress } from "../../src/analyzers/analyze-progress.js";
import { DATA_FILES } from "../../src/schema/data-files.js";
import { READINESS_DIMENSIONS } from "../../src/analyzers/readiness-score.js";

const validateInventory = (data: unknown) => validate(InventorySchema, data);
const validateImports = (data: unknown) => validate(ImportsSchema, data);
const validateClassifications = (data: unknown) => validate(ClassificationsSchema, data);
const validateZones = (data: unknown) => validate(ZonesSchema, data);
const validateComponents = (data: unknown) => validate(ComponentsSchema, data);

const CLI_PATH = join(import.meta.dirname, "../../dist/cli/index.js");
const FIXTURE_DIR = join(import.meta.dirname, "../fixtures/small-ts-project");
const REMIX_FIXTURE = join(import.meta.dirname, "../fixtures/remix-app");

describe("sourcevision analyze (e2e)", { timeout: 120_000 }, () => {
  let tmpDir: string;

  afterEach(async () => {
    // maxRetries/retryDelay: the win32 cases below terminate an analyze child
    // with TerminateProcess, and Windows releases the handles it held under
    // .sourcevision slightly after the `exit` event fires — so a bare rm here
    // failed with `EBUSY: resource busy or locked, rmdir` on CI after the
    // assertions had all passed. fs.rm retries only the codes that mean exactly
    // that (EBUSY/EPERM/ENOTEMPTY/EMFILE/ENFILE), so a genuine failure still
    // surfaces promptly.
    if (tmpDir) await rm(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("produces valid JSON outputs for small-ts-project", async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "sv-e2e-"));
    await cp(FIXTURE_DIR, tmpDir, { recursive: true });

    execFileSync(process.execPath, [CLI_PATH, "analyze", tmpDir, "--fast"], {
      encoding: "utf-8",
      timeout: 30000,
    });

    const svDir = join(tmpDir, ".sourcevision");

    // Check all expected files exist
    expect(existsSync(join(svDir, "manifest.json"))).toBe(true);
    expect(existsSync(join(svDir, "inventory.json"))).toBe(true);
    expect(existsSync(join(svDir, "imports.json"))).toBe(true);
    expect(existsSync(join(svDir, "zones.json"))).toBe(true);
    expect(existsSync(join(svDir, "components.json"))).toBe(true);
    expect(existsSync(join(svDir, "classifications.json"))).toBe(true);
    expect(existsSync(join(svDir, "llms.txt"))).toBe(true);
    expect(existsSync(join(svDir, "CONTEXT.md"))).toBe(true);

    // Validate each JSON file
    const inventory = JSON.parse(readFileSync(join(svDir, "inventory.json"), "utf-8"));
    expect(validateInventory(inventory).ok).toBe(true);

    const imports = JSON.parse(readFileSync(join(svDir, "imports.json"), "utf-8"));
    expect(validateImports(imports).ok).toBe(true);

    const classifications = JSON.parse(readFileSync(join(svDir, "classifications.json"), "utf-8"));
    expect(validateClassifications(classifications).ok).toBe(true);
    expect(classifications.files.length).toBeGreaterThan(0);

    const zones = JSON.parse(readFileSync(join(svDir, "zones.json"), "utf-8"));
    expect(validateZones(zones).ok).toBe(true);

    const components = JSON.parse(readFileSync(join(svDir, "components.json"), "utf-8"));
    expect(validateComponents(components).ok).toBe(true);

    // `--fast` means no LLM (schema/v1.ts: "`fast`: no LLM"), and nothing
    // asserted it. The declared-rule check called out regardless, and because
    // `findRuleDocs` also reads the `.sourcevision/hints.md` that analyze
    // writes on init, every project always had a document to extract from —
    // so a fast run on an 8-file fixture spent 17 of its 18.8 seconds in two
    // LLM calls, and timed out in CI where no vendor answers.
    const manifest = JSON.parse(readFileSync(join(svDir, "manifest.json"), "utf-8"));
    expect(manifest.lastAnalysis.mode).toBe("fast");
    expect(Object.keys(manifest.lastAnalysis.llm?.byTaskClass ?? {})).toEqual([]);
  });

  /**
   * The SDLC profile is built from its own bounded walk rather than from the
   * inventory, whose `codeOnly` filter drops the YAML, TOML and Dockerfiles it
   * reads. That makes it the one artifact an inventory-shaped smoke test would
   * not notice going missing — so the e2e asserts the file lands, parses
   * against its schema, and has been stripped of the absolute `projectDir`
   * that would otherwise make the artifact machine-specific.
   *
   * `readiness.json` is written from the same profile in the same pass and is
   * checked here too: the dashboard's status reads it, so an analysis that
   * produced a profile but no score is a half-written surface.
   */
  it("writes sdlc-profile.json, and the readiness score computed from it", async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "sv-e2e-"));
    await cp(FIXTURE_DIR, tmpDir, { recursive: true });

    execFileSync(process.execPath, [CLI_PATH, "analyze", tmpDir, "--fast"], {
      encoding: "utf-8",
      timeout: 30000,
    });

    const svDir = join(tmpDir, ".sourcevision");
    const profilePath = join(svDir, DATA_FILES.sdlcProfile);
    expect(existsSync(profilePath)).toBe(true);

    const profile = JSON.parse(readFileSync(profilePath, "utf-8"));
    expect(validate(SdlcProfileSchema, profile).ok).toBe(true);
    // Stripped before writing, so the artifact is portable across machines.
    expect(profile.projectDir).toBeUndefined();

    const readinessPath = join(svDir, DATA_FILES.readiness);
    expect(existsSync(readinessPath)).toBe(true);

    const readiness = JSON.parse(readFileSync(readinessPath, "utf-8"));
    expect(readiness.overall).toBeGreaterThanOrEqual(0);
    expect(readiness.overall).toBeLessThanOrEqual(100);
    expect(Object.keys(readiness.dimensions).sort()).toEqual([...READINESS_DIMENSIONS].sort());
  });

  // `--fast` makes no LLM calls, so a run that produces outbound.json under it
  // is also the evidence that nothing on this path needs a model.
  it("writes outbound.json on every run, with declared contracts, identically each time", async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "sv-e2e-"));
    await cp(FIXTURE_DIR, tmpDir, { recursive: true });
    writeFileSync(join(tmpDir, "openapi.yaml"), "openapi: 3.0.0\n");
    writeFileSync(join(tmpDir, "orders.proto"), 'syntax = "proto3";\n');

    const svDir = join(tmpDir, ".sourcevision");
    const outboundPath = join(svDir, "outbound.json");
    const run = () => execFileSync(process.execPath, [CLI_PATH, "analyze", tmpDir, "--fast"], { encoding: "utf-8", timeout: 30000 });

    run();
    expect(existsSync(outboundPath)).toBe(true);

    const first = readFileSync(outboundPath, "utf-8");
    const outbound = JSON.parse(first);
    expect(validate(OutboundSchema, outbound).ok).toBe(true);

    // The contract files are not in a code-only inventory; they still have to
    // be found, with the paths a consumer can open.
    expect(outbound.contracts).toEqual([
      { file: "openapi.yaml", kind: "openapi" },
      { file: "orders.proto", kind: "proto" },
    ]);

    // Canonical ordering, checked the way it will actually bite: a re-run over
    // an unchanged tree must not produce a diff.
    run();
    expect(readFileSync(outboundPath, "utf-8")).toBe(first);
  });

  it("publishes progress while it runs and leaves it finished, with the previous same-mode run attached", async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "sv-e2e-"));
    await cp(FIXTURE_DIR, tmpDir, { recursive: true });
    const svDir = join(tmpDir, ".sourcevision");
    const run = () => execFileSync(process.execPath, [CLI_PATH, "analyze", tmpDir, "--fast"], { encoding: "utf-8", timeout: 30000 });

    run();
    const first = readAnalyzeProgress(svDir)!;
    expect(first).toMatchObject({ status: "complete", running: false, stale: false, mode: "fast", phase: null, pass: null, batch: null });
    expect(first.pid).not.toBe(process.pid);
    expect(first.endedAt).toBeDefined();
    expect(first.phases.map((p) => [p.index, p.name])).toEqual([
      [1, "inventory"], [2, "imports"], [3, "classifications"], [4, "zones"], [5, "components"], [6, "callgraph"], [7, "tests"],
    ]);
    for (const p of first.phases.slice(0, 5)) expect(p).toMatchObject({ outcome: "ok" });
    expect(first.previous).toBeNull();

    run();
    const second = readAnalyzeProgress(svDir)!;
    expect(second.startedAt > first.startedAt).toBe(true);
    // The first run's own history line, not the second's.
    expect(second.previous?.at).toBeDefined();
    expect(Date.parse(second.previous!.at)).toBeLessThan(Date.parse(second.startedAt));
    expect(Object.keys(second.previous!.phases)).toEqual(
      expect.arrayContaining(["inventory", "imports", "classifications", "zones", "components"]),
    );

    // Each run records what it left behind, so the dashboard can say what the
    // next one changed without a second copy of the data files.
    const manifest = JSON.parse(readFileSync(join(svDir, "manifest.json"), "utf-8"));
    const outcome = manifest.lastAnalysis?.outcome;
    expect(outcome).toBeDefined();
    expect(outcome.files).toBeGreaterThan(0);
    expect(outcome.zoneIds.length).toBeGreaterThan(0);
    expect(typeof outcome.importEdges).toBe("number");
    expect(Object.values(outcome.findings).flat().every((key) => typeof key === "string")).toBe(true);
    // …and the previous run's travels with it, which is the side a diff needs.
    expect(second.previous?.outcome).toEqual(expect.objectContaining({ files: expect.any(Number), zoneIds: expect.any(Array) }));
  });

  // Windows has no POSIX signals: `child.kill("SIGTERM")` terminates the process
  // outright (TerminateProcess), so no handler runs and "Stopped (SIGTERM)" is never
  // recorded. The win32 case below covers what is left behind instead.
  it.skipIf(process.platform === "win32")("records a SIGTERM as a stop: progress failed, manifest phase in error, exit 143", async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "sv-e2e-"));
    await cp(FIXTURE_DIR, tmpDir, { recursive: true });
    const svDir = join(tmpDir, ".sourcevision");

    const child = spawn(process.execPath, [CLI_PATH, "analyze", tmpDir, "--fast"], { stdio: "ignore" });
    const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolveExit) => {
      child.once("exit", (code, signal) => resolveExit({ code, signal }));
    });
    try {
      // The handlers are installed before the progress file first says running (#562).
      await vi.waitFor(() => expect(readAnalyzeProgress(svDir)?.status).toBe("running"), {
        timeout: 20_000,
        interval: 5,
      });
      child.kill("SIGTERM");
    } catch (error) {
      child.kill("SIGKILL");
      throw error;
    }

    // 128 + SIGTERM(15); a run that finished before the signal would exit 0.
    expect(await exited).toEqual({ code: 143, signal: null });

    const progress = readAnalyzeProgress(svDir)!;
    expect(progress).toMatchObject({ status: "failed", running: false });
    expect(progress.error).toBe("Stopped (SIGTERM)");

    const manifest = JSON.parse(readFileSync(join(svDir, "manifest.json"), "utf-8"));
    const stopped = Object.values<{ status?: string; error?: string }>(manifest.modules ?? {})
      .filter((m) => m.status === "error");
    expect(stopped.map((m) => m.error)).toContain("Stopped (SIGTERM)");
  });

  it.runIf(process.platform === "win32")("reports the running file a terminated analyze left behind as interrupted", async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "sv-e2e-"));
    await cp(FIXTURE_DIR, tmpDir, { recursive: true });
    const svDir = join(tmpDir, ".sourcevision");

    const child = spawn(process.execPath, [CLI_PATH, "analyze", tmpDir, "--fast"], { stdio: "ignore" });
    const exited = new Promise<void>((resolveExit) => child.once("exit", () => resolveExit()));
    try {
      await vi.waitFor(() => expect(readAnalyzeProgress(svDir)?.status).toBe("running"), {
        timeout: 20_000,
        interval: 5,
      });
    } finally {
      child.kill("SIGTERM");
    }
    await exited;

    const progress = readAnalyzeProgress(svDir)!;
    // The run may have finished before the kill landed; otherwise its pid is dead.
    expect(["interrupted", "complete"]).toContain(progress.status);
    expect(progress.running).toBe(false);
  });

  it("produces deterministic output", async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "sv-e2e-"));
    await cp(FIXTURE_DIR, tmpDir, { recursive: true });

    // First run
    execFileSync(process.execPath, [CLI_PATH, "analyze", tmpDir, "--fast"], {
      encoding: "utf-8",
      timeout: 30000,
    });

    const svDir = join(tmpDir, ".sourcevision");
    const inv1 = readFileSync(join(svDir, "inventory.json"), "utf-8");
    const imp1 = readFileSync(join(svDir, "imports.json"), "utf-8");

    // Remove .sourcevision and run again
    // Retry: on Windows, antivirus/indexer can briefly hold freshly written files (EBUSY).
    await rm(svDir, { recursive: true, maxRetries: 10, retryDelay: 100 });

    execFileSync(process.execPath, [CLI_PATH, "analyze", tmpDir, "--fast"], {
      encoding: "utf-8",
      timeout: 30000,
    });

    const inv2 = readFileSync(join(svDir, "inventory.json"), "utf-8");
    const imp2 = readFileSync(join(svDir, "imports.json"), "utf-8");

    // inventory and imports should be identical (zones may vary due to timestamp in manifest)
    expect(inv1).toBe(inv2);
    expect(imp1).toBe(imp2);
  });

  it("supports --phase flag", async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "sv-e2e-"));
    await cp(FIXTURE_DIR, tmpDir, { recursive: true });

    // Run only phase 1
    execFileSync(process.execPath, [CLI_PATH, "analyze", tmpDir, "--phase=1"], {
      encoding: "utf-8",
      timeout: 30000,
    });

    const svDir = join(tmpDir, ".sourcevision");
    expect(existsSync(join(svDir, "inventory.json"))).toBe(true);
    expect(existsSync(join(svDir, "imports.json"))).toBe(false);
    expect(existsSync(join(svDir, "zones.json"))).toBe(false);
  });

  it("supports --only flag", async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "sv-e2e-"));
    await cp(FIXTURE_DIR, tmpDir, { recursive: true });

    // Run only inventory
    execFileSync(process.execPath, [CLI_PATH, "analyze", tmpDir, "--only=inventory"], {
      encoding: "utf-8",
      timeout: 30000,
    });

    const svDir = join(tmpDir, ".sourcevision");
    expect(existsSync(join(svDir, "inventory.json"))).toBe(true);
    expect(existsSync(join(svDir, "imports.json"))).toBe(false);
  });

  it("shows cached files on second run", async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "sv-e2e-"));
    await cp(FIXTURE_DIR, tmpDir, { recursive: true });

    // First run
    execFileSync(process.execPath, [CLI_PATH, "analyze", tmpDir, "--fast"], {
      encoding: "utf-8",
      timeout: 30000,
    });

    // Second run — should show "cached" in output
    const output = execFileSync(process.execPath, [CLI_PATH, "analyze", tmpDir, "--fast"], {
      encoding: "utf-8",
      timeout: 30000,
    });

    expect(output).toContain("cached");

    // Validate output is still correct
    const svDir = join(tmpDir, ".sourcevision");
    const inventory = JSON.parse(readFileSync(join(svDir, "inventory.json"), "utf-8"));
    expect(validateInventory(inventory).ok).toBe(true);
  });

  it("republishes the same analysisFingerprint when nothing changed", async () => {
    // A primer is distilled once and stamped with this value; every consumer
    // compares against it before trusting the primer. It must therefore survive
    // a re-analysis that found the same thing — including one that made no LLM
    // call and so could not have re-stamped anything. `analyzedAt` moves on
    // every run and is the reason this is not derived from the manifest alone.
    tmpDir = await mkdtemp(join(tmpdir(), "sv-e2e-"));
    await cp(FIXTURE_DIR, tmpDir, { recursive: true });
    const manifestPath = join(tmpDir, ".sourcevision", "manifest.json");
    const readManifest = () => JSON.parse(readFileSync(manifestPath, "utf-8"));

    execFileSync(process.execPath, [CLI_PATH, "analyze", tmpDir, "--fast"], {
      encoding: "utf-8",
      timeout: 30000,
    });
    const first = readManifest();

    execFileSync(process.execPath, [CLI_PATH, "analyze", tmpDir, "--fast"], {
      encoding: "utf-8",
      timeout: 30000,
    });
    const second = readManifest();

    expect(first.analysisFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(second.analysisFingerprint).toBe(first.analysisFingerprint);
    // Guard the premise: the timestamp really did move between the two runs,
    // so this is not passing because nothing was rewritten.
    expect(second.analyzedAt).not.toBe(first.analyzedAt);
  });

  it("changes analysisFingerprint when the tree changes", async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "sv-e2e-"));
    await cp(FIXTURE_DIR, tmpDir, { recursive: true });
    const manifestPath = join(tmpDir, ".sourcevision", "manifest.json");

    execFileSync(process.execPath, [CLI_PATH, "analyze", tmpDir, "--fast"], {
      encoding: "utf-8",
      timeout: 30000,
    });
    const before = JSON.parse(readFileSync(manifestPath, "utf-8")).analysisFingerprint;

    writeFileSync(
      join(tmpDir, "src", "added-by-test.ts"),
      "export const addedByTest = 1;\n",
    );
    execFileSync(process.execPath, [CLI_PATH, "analyze", tmpDir, "--fast"], {
      encoding: "utf-8",
      timeout: 30000,
    });

    expect(JSON.parse(readFileSync(manifestPath, "utf-8")).analysisFingerprint).not.toBe(before);
  });

  it("detects route modules in remix-app fixture", async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "sv-e2e-"));
    await cp(REMIX_FIXTURE, tmpDir, { recursive: true });

    execFileSync(process.execPath, [CLI_PATH, "analyze", tmpDir, "--fast"], {
      encoding: "utf-8",
      timeout: 30000,
    });

    const svDir = join(tmpDir, ".sourcevision");
    const components = JSON.parse(readFileSync(join(svDir, "components.json"), "utf-8"));

    expect(components.routeModules.length).toBeGreaterThan(0);
    expect(components.summary.totalRouteModules).toBeGreaterThan(0);
  });
});
