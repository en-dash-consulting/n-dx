/**
 * The merge queue only merges once main's required checks report on the
 * merge_group run it builds. ci.yml must therefore trigger on merge_group and
 * keep the check names below stable (TESTING.md, "Required CI check", says
 * which ones the ruleset requires). Read as text: no YAML dependency.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "../..");
// A Windows checkout has CRLF line endings; the parsing below splits on LF.
const ci = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf-8").replace(/\r\n/g, "\n");

/** Lines of the top-level `on:` block (up to the next top-level key). */
function onBlock(text) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => /^on:\s*$/.test(l));
  expect(start, "ci.yml has no top-level `on:` block").toBeGreaterThanOrEqual(0);
  const body = [];
  for (const l of lines.slice(start + 1)) {
    if (/^\S/.test(l) && !l.startsWith("#")) break;
    body.push(l);
  }
  return body;
}

describe("ci.yml merge queue support", () => {
  it("triggers on merge_group alongside push and pull_request", () => {
    const body = onBlock(ci);
    for (const trigger of ["push", "pull_request", "merge_group"]) {
      expect(
        body.some((l) => new RegExp(`^  ${trigger}:`).test(l)),
        `on: block lacks ${trigger}:`,
      ).toBe(true);
    }
  });

  it.each([
    "name: Build & Validate",
    "name: Tests (macOS)",
    "name: CLI Smoke (Windows)",
    "name: CLI Smoke Parity",
  ])("keeps required check %s", (entry) => {
    expect(ci).toContain(entry);
  });

  it("keeps the pull_request guard on the changeset requirement", () => {
    const step = ci.split("- name: Require changeset")[1]?.split("\n      - name:")[0];
    expect(step).toContain("github.event_name == 'pull_request'");
  });

  // "Validate changesets" detects the release PR by content instead: see
  // ci-changeset-checks.test.js.
  it("exempts only the release PR branch from Require changeset", () => {
    const step = ci.split("- name: Require changeset\n")[1]?.split("\n      - name:")[0];
    const condition = step?.match(/^ {8}if: (.*)$/m)?.[1] ?? "";
    expect(condition.match(/github\.head_ref.*$/)?.[0]).toBe(
      "github.head_ref != 'changeset-release/main'",
    );
  });
});
