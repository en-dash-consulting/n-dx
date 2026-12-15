// Unregistered: starts a process. Expected to fail naming the rule.
import { spawnSync } from "node:child_process";
import { it } from "vitest";

it("starts node", () => {
  spawnSync(process.execPath, ["-e", ""]);
});
