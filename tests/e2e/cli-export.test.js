/**
 * `ndx export --deploy=github` is a remote write: it force-pushes the export to
 * `origin/n-dx-dashboard`. It must not happen without the operator seeing what
 * is about to be published. Non-TTY runs — CI, a dashboard-spawned child, a
 * script — have no one to ask, so they need `--yes`; without it the command
 * prints the manifest and stops before writing or pushing anything.
 *
 * These tests stop at the gate on purpose: the full export needs a built
 * viewer, which an e2e fixture should not depend on.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CLI_PATH,
  DEFAULT_TIMEOUT,
  createTmpDir,
  hermeticEnv,
  removeTmpDir,
  setupSourcevisionDir,
} from "./e2e-helpers.js";

const REMOTE = "https://example.invalid/acme/widgets.git";
const WEB_CLI = fileURLToPath(new URL("../../packages/web/dist/cli/index.js", import.meta.url));

function ndx(args, cwd) {
  return spawnSync("node", [CLI_PATH, ...args], {
    cwd,
    encoding: "utf-8",
    timeout: DEFAULT_TIMEOUT,
    // stdin is a pipe, not a TTY — the shape of every unattended invocation.
    stdio: ["pipe", "pipe", "pipe"],
    env: hermeticEnv(),
  });
}

describe("ndx export", () => {
  let dir;

  beforeEach(async () => {
    dir = await createTmpDir("ndx-export-e2e-");
    await setupSourcevisionDir(dir);
    await mkdir(join(dir, ".rex", "prd_tree", "an-epic"), { recursive: true });
    await writeFile(join(dir, ".rex", "prd_tree", "an-epic", "index.md"), "---\nid: e1\ntitle: An epic\nlevel: epic\nstatus: pending\n---\n");
    await mkdir(join(dir, ".hench", "runs"), { recursive: true });
    await writeFile(join(dir, ".hench", "runs", "run-1.json"), JSON.stringify({ id: "run-1", startedAt: "2026-01-01T00:00:00.000Z", status: "completed" }));
    const git = (a) => execFileSync("git", a, { cwd: dir, stdio: "pipe" });
    git(["init", "-q"]);
    git(["remote", "add", "origin", REMOTE]);
  });

  afterEach(async () => {
    await removeTmpDir(dir);
  });

  describe("--deploy=github confirmation gate", () => {
    it("refuses without --yes when stdin is not a TTY, and pushes nothing", () => {
      const result = ndx(["export", "--deploy=github", dir], dir);

      expect(result.status).toBe(1);
      // The manifest names what would have been published.
      expect(result.stderr).toContain(REMOTE);
      expect(result.stderr).toContain("n-dx-dashboard");
      expect(result.stderr).toContain("1 hench run");
      expect(result.stderr).toMatch(/transcripts?:\s+(excluded|not included)/i);
      expect(result.stderr).toContain("--yes");
      // Nothing was written or pushed.
      expect(existsSync(join(dir, "ndx-export"))).toBe(false);
      const branches = execFileSync("git", ["branch", "--list", "n-dx-dashboard"], { cwd: dir, encoding: "utf-8" });
      expect(branches.trim()).toBe("");
    });

    it("passes the gate with --yes", () => {
      const result = ndx(["export", "--deploy=github", "--yes", dir], dir);

      // The export itself may still fail later in this fixture (no built
      // viewer, unreachable remote) — what matters is that the refusal did not
      // fire and the export started.
      expect(result.stderr).not.toContain("requires confirmation");
      expect(result.stdout).toContain("[export] generating static dashboard");
    });
  });

  describe("--help", () => {
    it("documents the transcript and confirmation flags and what is published", () => {
      const result = ndx(["export", "--help"], dir);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("--include-transcripts");
      expect(result.stdout).toContain("--yes");
      expect(result.stdout).toMatch(/not published/i);
    });
  });

  describe("published run records", () => {
    // A run record whose free-text fields all carry the same sentinel. The
    // published files are written in step 3 of the export, before the viewer
    // assets are needed, so this assertion holds whether or not the viewer is
    // built in the checkout running the test.
    const SENTINEL = "sk-ant-api03-LEAKED-FROM-DOTENV";

    async function writeLeakyRun() {
      await writeFile(join(dir, ".hench", "runs", "run-1.json"), JSON.stringify({
        id: "run-1",
        taskId: "t1",
        taskTitle: "Wire the thing",
        startedAt: "2026-01-01T00:00:00.000Z",
        status: "failed",
        turns: 2,
        error: `ENOENT while reading ${SENTINEL}`,
        tokenUsage: { input: 1, output: 1 },
        structuredSummary: {
          counts: { filesRead: 1, filesChanged: 1, commandsExecuted: 1, testsRun: 1, toolCallsTotal: 2 },
          commandsExecuted: [{ command: `curl -H "Authorization: Bearer ${SENTINEL}" https://x`, exitStatus: "ok", durationMs: 1 }],
          testsRun: [{ command: `pnpm test # ${SENTINEL}`, passed: false, durationMs: 1 }],
          postRunTests: { ran: true, passed: false, output: `env dump: KEY=${SENTINEL}`, error: `spawn: ${SENTINEL}`, targetedFiles: [] },
        },
        testGate: {
          ran: true,
          passed: false,
          packages: [{ name: "packages/hench", passed: false, failureOutput: `AssertionError: ${SENTINEL}` }],
          error: `vitest: ${SENTINEL}`,
        },
        dependencyAudit: { ran: false, skipped: false, error: `audit: ${SENTINEL}`, commands: { audit: { command: "pnpm audit", exitCode: null, ran: false, error: `spawn ENOENT ${SENTINEL}` } } },
        cleanupTransformations: { ran: true, appliedCount: 0, rolledBackCount: 1, batches: [{ transformations: [], validated: false, rolledBack: true, error: `tsc: ${SENTINEL}` }], error: `cleanup: ${SENTINEL}` },
        diagnostics: { tokenDiagnosticStatus: "complete", parseMode: "stream-json", notes: [`codex_usage_missing: ${SENTINEL}`] },
        toolCalls: [{ turn: 1, tool: "read_file", input: { path: ".env" }, output: SENTINEL, durationMs: 1 }],
      }));
    }

    /** Fail on the CLI's own error rather than on a missing output file. */
    function expectExported(result) {
      expect(result.status, `ndx export exited ${result.status}\n${result.stderr}`).toBe(0);
    }

    it("strip every free-text field from the per-run file and the index", async () => {
      await writeLeakyRun();
      expectExported(ndx(["export", dir], dir));

      const outDir = join(dir, "ndx-export", "api", "hench");
      const detail = await readFile(join(outDir, "runs", "run-1.json"), "utf-8");
      const index = await readFile(join(outDir, "runs.json"), "utf-8");

      expect(detail).not.toContain(SENTINEL);
      expect(index).not.toContain(SENTINEL);

      // …and the run is still there, summarised, not silently dropped.
      const parsed = JSON.parse(index);
      expect(parsed.total).toBe(1);
      expect(parsed.runs[0].id).toBe("run-1");
      expect(parsed.runs[0].status).toBe("failed");
      expect(parsed.runs[0].transcriptOmitted).toBe(true);
      expect(JSON.parse(detail).structuredSummary.counts.toolCallsTotal).toBe(2);
    });

    it("publish the full record under --include-transcripts", async () => {
      await writeLeakyRun();
      expectExported(ndx(["export", "--include-transcripts", dir], dir));

      const outDir = join(dir, "ndx-export", "api", "hench");
      expect(await readFile(join(outDir, "runs", "run-1.json"), "utf-8")).toContain(SENTINEL);

      // The index is a summary either way, but its one transcript-bearing
      // field — `error` — comes back with the opt-in.
      const index = JSON.parse(await readFile(join(outDir, "runs.json"), "utf-8"));
      expect(index.runs[0].error).toBe(`ENOENT while reading ${SENTINEL}`);
      expect(index.runs[0].transcriptOmitted).toBeUndefined();
    });
  });

  describe("published feature toggles", () => {
    // Written in step 4, before the viewer assets, like the run records.
    it("are GET /api/features's shape, with no feature on that needs a server", async () => {
      await writeFile(join(dir, ".n-dx.json"), JSON.stringify({
        features: { web: { sidecar: true }, sourcevision: { ask: true }, rex: { showTokenBudget: true }, hench: { runVerdict: true } },
      }));
      const result = ndx(["export", dir], dir);
      expect(result.status, `ndx export exited ${result.status}\n${result.stderr}`).toBe(0);

      const published = JSON.parse(await readFile(join(dir, "ndx-export", "api", "features.json"), "utf-8"));
      expect(Object.keys(published)).toEqual(["toggles"]);
      const served = JSON.parse(execFileSync(process.execPath, [WEB_CLI, "features", dir], { encoding: "utf-8", env: hermeticEnv() }));
      expect(published.toggles.map((t) => t.key)).toEqual(served.toggles.map((t) => t.key));
      for (const t of published.toggles) {
        expect(t, t.key).toMatchObject({ label: expect.any(String), package: expect.any(String), defaultValue: expect.any(Boolean), enabled: expect.any(Boolean) });
      }
      const on = published.toggles.filter((t) => t.enabled).map((t) => t.key).sort();
      expect(on).toEqual(["rex.showTokenBudget"]);
    });
  });

  describe("the needs-work set", () => {
    // Written in step 1, before the viewer assets are needed. The static
    // dashboard reads its recommended fixes and "!" zones from it.
    it("is pre-rendered from sourcevision's rule, as /api/sv/needs-work serves it", async () => {
      const zone = (id, cohesion, coupling) =>
        ({ id, name: id, description: "", files: [`src/${id}/a.ts`], entryPoints: [], cohesion, coupling });
      await writeFile(join(dir, ".sourcevision", "zones.json"), JSON.stringify({
        zones: [zone("loose", 0.2, 0.1), zone("admin", 0.9, 0.1), zone("healthy", 0.9, 0.1)],
        crossings: [],
        unzoned: [],
        findings: [{ type: "anti-pattern", pass: 1, scope: "admin", severity: "critical", text: "admin is broken" }],
      }));
      const result = ndx(["export", dir], dir);
      expect(result.stderr).not.toContain("skipped the needs-work set");

      const set = JSON.parse(await readFile(join(dir, "ndx-export", "api", "sv", "needs-work.json"), "utf-8"));
      expect(set.zones).toEqual({
        loose: { mark: "warn", needsWork: false, concerns: ["cohesion"] },
        admin: { mark: "crit", needsWork: true, recommendation: expect.any(String), concerns: [] },
      });
      expect(set.items.map((i) => i.zones)).toContainEqual(["admin"]);
    });
  });

  describe("output directory hygiene", () => {
    it("says so when it adds the entry, rather than editing .gitignore silently", () => {
      const result = ndx(["export", "--deploy=github", "--yes", dir], dir);
      expect(result.stdout).toContain("added ndx-export/ to .gitignore");
    });

    it("leaves a git-tracked out-dir alone, and says why", async () => {
      // `--out-dir=docs/site` feeding someone's own Pages pipeline: a
      // directory they commit on purpose. Ignoring it would not untrack what
      // is there, only hide everything written afterwards.
      await mkdir(join(dir, "docs", "site"), { recursive: true });
      await writeFile(join(dir, "docs", "site", "index.html"), "<!doctype html>\n");
      execFileSync("git", ["add", "docs/site/index.html"], { cwd: dir, stdio: "pipe" });
      execFileSync(
        "git",
        ["-c", "user.email=t@example.com", "-c", "user.name=T", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "site"],
        { cwd: dir, stdio: "pipe" },
      );

      const result = ndx(["export", "--out-dir=docs/site", "--deploy=github", "--yes", dir], dir);
      expect(result.stdout).toContain("docs/site is git-tracked — not adding it to .gitignore");
      expect(result.stdout).not.toContain("added docs/site/ to .gitignore");

      const ignore = await readFile(join(dir, ".gitignore"), "utf-8").catch(() => "");
      expect(ignore.split("\n")).not.toContain("docs/site/");
    });

    it("gitignores an untracked out-dir the user chose", async () => {
      // The same flag, on a directory git knows nothing about: ignoring it is
      // right, and is still announced.
      const result = ndx(["export", "--out-dir=build/preview", "--deploy=github", "--yes", dir], dir);
      expect(result.stdout).toContain("added build/preview/ to .gitignore");

      const ignore = await readFile(join(dir, ".gitignore"), "utf-8").catch(() => "");
      expect(ignore.split("\n")).toContain("build/preview/");
    });

    it("gitignores the default out-dir when export runs inside the project", async () => {
      // Even a run that stops at the gate must not leave `ndx-export/`
      // committable — the gitignore entry is written before any output is.
      ndx(["export", "--deploy=github", "--yes", dir], dir);
      const ignore = await readFile(join(dir, ".gitignore"), "utf-8").catch(() => "");
      expect(ignore.split("\n")).toContain("ndx-export/");
    });
  });
});
