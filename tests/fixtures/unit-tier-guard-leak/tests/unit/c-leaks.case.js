// A unit test that leaves a spawn and a never-cancelled timer for the next
// file (d-runs.case.js) to set off. Neither runs here, so this file passes.
import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import { leave } from "../../leak.mjs";

it("leaves a spawn and a timer running", () => {
  leave("unit-spawn", () => spawnSync(process.execPath, ["-e", ""]));
  leave("unit-timer", () => new Promise((resolve) => setTimeout(resolve, 1)));
  expect(1).toBe(1);
});
