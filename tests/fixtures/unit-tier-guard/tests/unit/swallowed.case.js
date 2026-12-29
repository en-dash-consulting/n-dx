// Unregistered: starts git and swallows the refusal. Expected to fail anyway.
import { execFileSync } from "node:child_process";
import { it } from "vitest";

it("starts git and ignores the error", () => {
  try {
    execFileSync("git", ["--version"]);
  } catch {
    // The code under test may catch it; the guard still fails the test.
  }
});
