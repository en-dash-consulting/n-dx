// Unregistered and within the rule: file I/O under its own temp directory,
// and a zero-delay yield. Expected to pass.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

it("writes and reads a temp file", async () => {
  const dir = mkdtempSync(join(tmpdir(), "unit-tier-case-"));
  writeFileSync(join(dir, "a.txt"), "x");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(readFileSync(join(dir, "a.txt"), "utf-8")).toBe("x");
  rmSync(dir, { recursive: true, force: true });
});
