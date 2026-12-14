import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

// Exercise the executable's spawn options without requiring a denied socket
// or recursively invoking Vitest. All built-in stubs live in the child only.
describe("bind-aware Vitest launcher", () => {
  it.each([true, false])("propagates exclusions only when bind fails (available=%s)", available => {
    const script = `
      import net from "node:net";
      import child from "node:child_process";
      import { EventEmitter } from "node:events";
      import { syncBuiltinESMExports } from "node:module";
      net.createServer = () => Object.assign(new EventEmitter(), {
        listen(port, host, ready) { ${available ? "ready()" : 'this.emit("error")'} },
        close(done) { done() },
      });
      child.spawnSync = (_, args, { env }) => {
        console.log(JSON.stringify(env.NDX_TEST_EXTRA_EXCLUDE ?? null));
        return { status: 0 };
      };
      syncBuiltinESMExports();
      delete process.env.NDX_TEST_EXTRA_EXCLUDE;
      process.argv[2] = "root";
      await import("./scripts/run-vitest-bind-aware.mjs");
    `;
    const output = execFileSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });
    const excludes = JSON.parse(output.trim().split("\n").at(-1));
    if (available) expect(excludes).toBeNull();
    else expect(excludes.split("\n")).toContain("tests/e2e/mcp-transport.test.js");
  });
});
