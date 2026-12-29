// Registered for spawns-process, and starts one. Expected to pass.
import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";

it("starts node", () => {
  expect(spawnSync(process.execPath, ["-e", ""]).status).toBe(0);
});
