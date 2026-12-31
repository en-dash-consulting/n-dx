// Not in a unit tier, so not guarded: leaves a spawn for the next file
// (tests/unit/b-runs.case.js) to set off. Expected to pass.
import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import { leave } from "../../leak.mjs";

it("leaves a spawn running", () => {
  leave("integration-spawn", () => spawnSync(process.execPath, ["-e", ""]));
  expect(1).toBe(1);
});
