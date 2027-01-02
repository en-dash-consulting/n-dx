/**
 * Every caller of `POST /api/trust/accept` in this repository says which
 * settings it showed.
 *
 * The route takes a request without a `digest` for "trust what is there now",
 * which stays for scripts people wrote. A page of ours that sent none would
 * accept settings that changed after somebody looked. This reads the sources;
 * what each caller really sends is held by its own package's tests.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { callText } from "../../scripts/lib/windows-hide-scan.mjs";

const ROOT = resolve(import.meta.dirname, "../..");
const SKIPPED_DIRS = new Set(["node_modules", "dist", "build", "release", "coverage", "tests", "scripts"]);
/** The address: written out, built from the route's base, or by its name in packages/app. */
const ADDRESS = /trust\/accept\b|\bTRUST_PATH\}\/accept\b|\bTRUST_ACCEPT_PATH\b/;
const ROUTE = "packages/web/src/server/routes-trust.ts";

function sourcesIn(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return SKIPPED_DIRS.has(entry.name) ? [] : sourcesIn(path);
    return /\.(?:[cm]?[jt]s|tsx)$/.test(entry.name) ? [path] : [];
  });
}

/** Each call whose first argument is the address, from its opening parenthesis to its close. */
const acceptCalls = (source) =>
  [...source.matchAll(/\(\s*[^(),]*/g)].filter(([start]) => ADDRESS.test(start)).map(({ index }) => callText(source, index));

const saysWhatWasShown = (call) => /\bdigest\b/.test(call);

describe("accepting a project's settings", () => {
  const callers = sourcesIn(join(ROOT, "packages"))
    .map((path) => ({ file: relative(ROOT, path).split(sep).join("/"), source: readFileSync(path, "utf-8") }))
    .filter(({ file, source }) => file !== ROUTE && ADDRESS.test(source));

  it("is asked for in these files only", () => {
    // Add a new caller here once its own tests hold what it sends.
    expect(callers.map(({ file }) => file).sort()).toEqual([
      "packages/app/src/source/trust.ts",
      "packages/web/src/viewer/components/repo-trust-strip.ts",
    ]);
  });

  it("is asked for with the digest of what was shown", () => {
    for (const { file, source } of callers) {
      const calls = acceptCalls(source);
      expect(calls.length, `${file} names the address, but no call to it was found`).toBeGreaterThan(0);
      expect(calls.filter((call) => !saysWhatWasShown(call)), `${file}: send the \`digest\` that came with what was shown`).toEqual([]);
    }
  });

  it.each([
    ['fetch("/api/trust/accept", { method: "POST", body: "{}" })', false],
    ["call(TRUST_ACCEPT_PATH, {})", false],
    ["call(`${TRUST_PATH}/accept`)", false],
    ['fetch("/api/trust/accept", { method: "POST", body: JSON.stringify({ digest: view.digest }) })', true],
  ])("reads %s as a call, saying what was shown: %s", (source, says) => {
    expect(acceptCalls(source).map(saysWhatWasShown)).toEqual([says]);
  });
});
