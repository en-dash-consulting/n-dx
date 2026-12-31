#!/usr/bin/env node

/**
 * Warn when the committed sourcevision baseline is old.
 *
 * The zone gates in tests/e2e/architecture-policy.test.js read the tracked
 * `.sourcevision/` analysis in CI. An old baseline has never seen newer files,
 * so the gates pass on a picture of the code that no longer exists. This
 * reads `analyzedAt` and `gitSha` from `.sourcevision/manifest.json` and
 * prints a warning (a GitHub annotation under Actions) once the baseline is
 * more than {@link MAX_AGE_DAYS} days or {@link MAX_COMMITS} commits old.
 *
 * Advisory only: it always exits 0. A refresh is a full model-backed scan
 * (see TESTING.md, "Which architecture gates run where"), not something a PR
 * author should be blocked on.
 *
 * Counting commits needs the baseline commit in local history. A shallow
 * checkout does not have it; the check then judges by date alone and says so.
 *
 * @see tests/unit/check-analysis-age.test.js
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { invokedDirectly } from "./lib/invoked-directly.mjs";

export const MAX_AGE_DAYS = 30;
export const MAX_COMMITS = 1000;
export const MANIFEST_PATH = join(".sourcevision", "manifest.json");

const DAY_MS = 24 * 60 * 60 * 1000;
const REFRESH_HINT = "Refresh it with a full `ndx analyze --deep .` (see TESTING.md).";

/**
 * Judge a manifest's age.
 *
 * @param {object} input
 * @param {{ analyzedAt?: string, gitSha?: string } | null} input.manifest  Parsed manifest, or null when absent.
 * @param {Date} input.now
 * @param {number | null} input.commitsSince  Commits from the baseline to HEAD; null when history is unavailable.
 * @returns {{ status: "missing" | "fresh" | "stale", message: string, ageDays?: number, commitsSince?: number | null }}
 */
export function assessBaseline({ manifest, now, commitsSince }) {
  if (!manifest) {
    return {
      status: "missing",
      message: `No committed analysis at ${MANIFEST_PATH}; the zone gates have no baseline. ${REFRESH_HINT}`,
    };
  }
  const analyzedMs = Date.parse(manifest.analyzedAt ?? "");
  if (Number.isNaN(analyzedMs)) {
    return {
      status: "missing",
      message: `${MANIFEST_PATH} has no valid analyzedAt, so its age is unknown. ${REFRESH_HINT}`,
    };
  }

  const ageDays = Math.floor((now.getTime() - analyzedMs) / DAY_MS);
  const sha = (manifest.gitSha ?? "").slice(0, 9) || "an unknown commit";
  const commitsKnown = typeof commitsSince === "number";
  const tooOld = ageDays > MAX_AGE_DAYS || (commitsKnown && commitsSince > MAX_COMMITS);

  const age = commitsKnown
    ? `${ageDays} days and ${commitsSince} commits old`
    : `${ageDays} days old (commit count unavailable: history does not reach ${sha}, so judged by date alone)`;
  const base = `The committed analysis (${sha}, ${manifest.analyzedAt}) is ${age}`;

  if (!tooOld) {
    return { status: "fresh", ageDays, commitsSince, message: `${base}.` };
  }
  return {
    status: "stale",
    ageDays,
    commitsSince,
    message: `${base}; the limit is ${MAX_AGE_DAYS} days or ${MAX_COMMITS} commits. ${REFRESH_HINT}`,
  };
}

/**
 * Read the manifest under rootDir. Missing → null; unparseable → manifest with no analyzedAt.
 * @param {string} rootDir
 */
export function readManifest(rootDir) {
  const path = join(rootDir, MANIFEST_PATH);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf-8"));
  } catch {
    // Unparseable JSON is reported as "no valid analyzedAt" by assessBaseline.
    return {};
  }
}

/**
 * Commits from `sha` to HEAD, or null when local history cannot answer
 * (shallow checkout, unknown commit, not a git repository).
 * @param {string} rootDir
 * @param {string | undefined} sha
 */
export function countCommitsSince(rootDir, sha) {
  if (!sha) return null;
  const git = (args) =>
    execFileSync("git", args, {
      cwd: rootDir,
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    }).trim();
  try {
    git(["cat-file", "-e", `${sha}^{commit}`]);
    // In a shallow clone the commit can be present while the path to HEAD is cut.
    if (git(["rev-parse", "--is-shallow-repository"]) === "true") return null;
    return Number.parseInt(git(["rev-list", "--count", `${sha}..HEAD`]), 10);
  } catch {
    // git exits non-zero when the commit is absent: history unavailable.
    return null;
  }
}

/** Format a result for the console, as a GitHub annotation under Actions. */
export function formatResult(result, { githubActions }) {
  if (result.status === "fresh") return `✓ ${result.message}`;
  return githubActions
    ? `::warning title=Committed analysis is out of date::${result.message}`
    : `warning: ${result.message}`;
}

if (invokedDirectly(import.meta.url)) {
  const rootDir = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), "..");
  const manifest = readManifest(rootDir);
  const result = assessBaseline({
    manifest,
    now: new Date(),
    commitsSince: manifest ? countCommitsSince(rootDir, manifest.gitSha) : null,
  });
  console.log(formatResult(result, { githubActions: process.env.GITHUB_ACTIONS === "true" }));
}
