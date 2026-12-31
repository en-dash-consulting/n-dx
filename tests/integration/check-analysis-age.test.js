/**
 * The committed-analysis age warning against real git history: a full
 * checkout counts commits, a shallow one falls back to the date, and the
 * script never exits non-zero.
 *
 * @see scripts/check-analysis-age.mjs
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { countCommitsSince } from "../../scripts/check-analysis-age.mjs";
import { removeTempDir } from "../temp-dir.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "scripts", "check-analysis-age.mjs");
const git = (cwd, ...args) =>
  execFileSync("git", args, { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], windowsHide: true }).trim();

// The script's wording depends on GITHUB_ACTIONS, so every run states it rather than inheriting it.
const runScript = (dir, { githubActions }) =>
  execFileSync(process.execPath, [SCRIPT, dir], {
    encoding: "utf-8",
    env: { ...process.env, GITHUB_ACTIONS: githubActions ? "true" : "" },
    windowsHide: true,
  });

describe("check-analysis-age against git history", () => {
  let root;
  let full;
  let shallow;
  let baseSha;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "analysis-age-git-"));
    full = join(root, "full");
    await mkdir(full);
    git(full, "init", "-q");
    for (let i = 0; i < 4; i++) {
      git(full, "commit", "-q", "--allow-empty", "-m", `c${i}`);
      if (i === 0) baseSha = git(full, "rev-parse", "HEAD");
    }
    await mkdir(join(full, ".sourcevision"));
    await writeFile(
      join(full, ".sourcevision", "manifest.json"),
      JSON.stringify({ analyzedAt: "2020-01-01T00:00:00.000Z", gitSha: baseSha }),
    );
    git(full, "add", ".");
    git(full, "commit", "-q", "-m", "baseline");

    shallow = join(root, "shallow");
    git(root, "clone", "-q", "--depth", "1", pathToFileURL(full).href, shallow);
  });

  afterAll(async () => {
    await removeTempDir(root);
  });

  it("counts commits from the baseline in a full checkout", () => {
    expect(countCommitsSince(full, baseSha)).toBe(4);
  });

  it("returns null in a shallow checkout instead of erroring", () => {
    expect(countCommitsSince(shallow, baseSha)).toBeNull();
  });

  it("warns by date alone in a shallow checkout and exits 0", () => {
    const out = runScript(shallow, { githubActions: true });
    expect(out).toMatch(/^::warning /);
    expect(out).toContain("judged by date alone");
  });

  it("exits 0 with a warning when the manifest is missing", async () => {
    const empty = join(root, "empty");
    await mkdir(empty);
    expect(runScript(empty, { githubActions: false })).toMatch(/^warning: No committed analysis/);
    const annotation = runScript(empty, { githubActions: true });
    expect(annotation).toMatch(/^::warning /);
    expect(annotation).toContain("No committed analysis");
  });
});
