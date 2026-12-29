import { expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

it("runs the CLI in a child process", () => {
  const cli = join(import.meta.dirname, "src", "cli.mjs");
  const out = execFileSync(process.execPath, [cli, "2", "1"], { encoding: "utf8", windowsHide: true });
  expect(out.trim()).toBe("first");
});
