// Unregistered: starts a process from top-level code, outside every test and
// hook, where the guard knows no owner. Expected to fail saying so.
import { spawnSync } from "node:child_process";
import { it } from "vitest";

spawnSync(process.execPath, ["-e", ""]);

it("is never reached", () => {});
