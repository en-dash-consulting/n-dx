import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { hermeticEnv } from "../hermetic-harness.mjs";

describe("prototype names are unknown CLI commands", () => {
  it.each(["rex", "hench", "sourcevision"])("%s rejects inherited command names", (pkg) => {
    for (const command of ["toString", "constructor", "__proto__"]) {
      const result = spawnSync(process.execPath, [join(import.meta.dirname, "../../packages", pkg, "dist/cli/index.js"), command], {
        encoding: "utf-8", windowsHide: true, timeout: 15_000, env: hermeticEnv(),
      });
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(`Unknown command: ${command}`);
      expect(result.stderr).not.toContain("is an orchestrator command");
    }
  });
});
