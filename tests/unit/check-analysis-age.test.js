/**
 * The committed-analysis age warning: fresh, old and missing baselines.
 *
 * The git half (counting commits, shallow fallback) spawns git and lives in
 * tests/integration/check-analysis-age.test.js.
 *
 * @see scripts/check-analysis-age.mjs
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  assessBaseline,
  formatResult,
  readManifest,
  MAX_AGE_DAYS,
  MAX_COMMITS,
} from "../../scripts/check-analysis-age.mjs";

const NOW = new Date("2026-12-28T00:00:00.000Z");
const daysAgo = (n) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000).toISOString();
const manifest = (days) => ({ analyzedAt: daysAgo(days), gitSha: "77aa2d7f7a686d4f21002fe106b741b5d57c293b" });

describe("assessBaseline", () => {
  it("passes a fresh baseline quietly", () => {
    const r = assessBaseline({ manifest: manifest(3), now: NOW, commitsSince: 40 });
    expect(r.status).toBe("fresh");
    expect(formatResult(r, { githubActions: true })).not.toContain("::warning");
  });

  it("warns on a baseline older than the day limit, naming its age", () => {
    const r = assessBaseline({ manifest: manifest(MAX_AGE_DAYS + 37), now: NOW, commitsSince: 200 });
    expect(r.status).toBe("stale");
    expect(r.message).toContain(`${MAX_AGE_DAYS + 37} days and 200 commits old`);
    expect(r.message).toContain("77aa2d7f7");
  });

  it("warns on a recent baseline with more commits than the limit", () => {
    const r = assessBaseline({ manifest: manifest(5), now: NOW, commitsSince: MAX_COMMITS + 1 });
    expect(r.status).toBe("stale");
    expect(r.message).toContain(`${MAX_COMMITS + 1} commits`);
  });

  it("does not warn at exactly the limits", () => {
    const r = assessBaseline({ manifest: manifest(MAX_AGE_DAYS), now: NOW, commitsSince: MAX_COMMITS });
    expect(r.status).toBe("fresh");
  });

  it("judges by date alone without history, and says so", () => {
    const old = assessBaseline({ manifest: manifest(60), now: NOW, commitsSince: null });
    expect(old.status).toBe("stale");
    expect(old.message).toContain("judged by date alone");

    const recent = assessBaseline({ manifest: manifest(2), now: NOW, commitsSince: null });
    expect(recent.status).toBe("fresh");
    expect(recent.message).toContain("judged by date alone");
  });

  it("warns when the manifest is missing", () => {
    const r = assessBaseline({ manifest: null, now: NOW, commitsSince: null });
    expect(r.status).toBe("missing");
    expect(r.message).toContain(".sourcevision");
  });

  it("warns when analyzedAt is absent or invalid", () => {
    const r = assessBaseline({ manifest: { analyzedAt: "yesterday" }, now: NOW, commitsSince: null });
    expect(r.status).toBe("missing");
    expect(r.message).toContain("analyzedAt");
  });
});

describe("formatResult", () => {
  const stale = assessBaseline({ manifest: manifest(90), now: NOW, commitsSince: null });

  it("emits a GitHub warning annotation under Actions", () => {
    expect(formatResult(stale, { githubActions: true })).toMatch(/^::warning title=[^:]+::The committed analysis/);
  });

  it("emits a plain warning elsewhere", () => {
    expect(formatResult(stale, { githubActions: false })).toMatch(/^warning: /);
  });
});

describe("readManifest", () => {
  let root;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "analysis-age-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("returns null when there is no manifest", () => {
    expect(readManifest(root)).toBeNull();
  });

  it("parses a manifest", async () => {
    await mkdir(join(root, ".sourcevision"));
    await writeFile(join(root, ".sourcevision", "manifest.json"), JSON.stringify(manifest(1)));
    expect(readManifest(root).gitSha).toBe(manifest(1).gitSha);
  });

  it("reads an unparseable manifest as one with no date", async () => {
    await mkdir(join(root, ".sourcevision"));
    await writeFile(join(root, ".sourcevision", "manifest.json"), "{ not json");
    const r = assessBaseline({ manifest: readManifest(root), now: NOW, commitsSince: null });
    expect(r.status).toBe("missing");
  });
});
