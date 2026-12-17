import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Exercise the executable without needing a denied bind or recursively running Vitest.
// `listed` is what a mocked `vitest list` prints for a shard, relative to the cwd.
function launch(profile, { available = false, required = false, files = [], listed = [] } = {}) {
  const script = `
    import net from "node:net";
    import child from "node:child_process";
    import { resolve } from "node:path";
    import { EventEmitter } from "node:events";
    import { syncBuiltinESMExports } from "node:module";
    net.createServer = () => Object.assign(new EventEmitter(), {
      listen(port, host, ready) { ${available ? "ready()" : 'this.emit("error")'} },
      close(done) { done() },
    });
    child.spawnSync = (_, args, { env }) => {
      if (args[1] === "list") {
        console.log("list=" + JSON.stringify({ args }));
        const json = ${JSON.stringify(listed)}.map((file) => ({ file: resolve(file) }));
        return { status: 0, stdout: JSON.stringify(json), stderr: "" };
      }
      console.log("spawn=" + JSON.stringify({ args, excludes: env.NDX_TEST_EXTRA_EXCLUDE?.split("\\n") }));
      return { status: 0 };
    };
    syncBuiltinESMExports();
    process.argv = ["node", "launcher", ...${JSON.stringify([profile, ...files])}];
    await import("./scripts/run-vitest-bind-aware.mjs");
  `;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: { ...process.env, NDX_TEST_GATE_REQUIRED: required ? "1" : "0",
      CODEX_SANDBOX_NETWORK_DISABLED: "1", NDX_TEST_EXTRA_EXCLUDE: "stale" },
  });
  expect(result.stderr).toBe("");
  const read = prefix => {
    const line = result.stdout.split(/\r?\n/).find(s => s.startsWith(prefix));
    return line && JSON.parse(line.slice(prefix.length));
  };
  return { status: result.status, marker: read("test-gate: excluded="), child: read("spawn="), list: read("list=") };
}

describe("bind-aware Vitest launcher", () => {
  it("uses the actual probe when a sandbox flag or inherited exclusion is stale", () => {
    const result = launch("web", { available: true, required: true });
    expect(result.status).toBe(0);
    expect(result.marker).toBeUndefined();
    expect(result.child.excludes).toBeUndefined();
  });

  it.each([
    ["root", "tests/e2e/mcp-transport.test.js"],
    ["sourcevision", "tests/e2e/cli-serve.test.ts"],
    ["web", "tests/integration/server/routes-hench-redaction.test.ts"],
    ["desktop", "tests/integration/update-hub.test.ts"],
  ])("names the exact exclusions for standalone %s", (profile, file) => {
    const { marker, child, status } = launch(profile, { files: [file] });
    expect(status).toBe(0);
    expect(marker).toEqual({ profile, reason: "loopback unavailable", files: [file] });
    if (profile === "root") expect(child.args).toContain("**/" + file);
    else expect(child.excludes).toEqual([file]);
  });

  it("keeps nonbinding server tests in the web suite", () => {
    const { child, marker } = launch("web");
    expect(marker.files).toContain("tests/integration/server/port.test.ts");
    expect(marker.files).not.toContain("tests/unit/server/aggregation-cache.test.ts");
    expect(child.excludes).toEqual(marker.files);
  });

  it("finds server fixtures by scanning, not only the two named files", () => {
    const { marker } = launch("web");
    expect(marker.files.filter((file) => file.startsWith("tests/integration/server/"))).not.toEqual([]);
  });

  it("fails before running an incomplete required suite", () => {
    const result = launch("web", { required: true, files: ["tests/integration/server", "--reporter=verbose"] });
    expect(result.status).toBe(1);
    expect(result.marker.files).toContain("tests/integration/server/port.test.ts");
    expect(result.marker.files).not.toContain("tests/integration/smart-add-dispatch.test.ts");
    expect(result.child).toBeUndefined();
  });

  it.each([["web", "aggregation-cache.test.ts"], ["root", "tests/e2e/cli-dev.test.js"]])(
    "allows a required %s selection that needs no binding", (profile, file) => {
      const result = launch(profile, { required: true, files: ["--reporter", "verbose", file] });
      expect(result.status).toBe(0);
      expect(result.marker).toBeUndefined();
      expect(result.child.excludes).toBeUndefined();
    },
  );

  describe("with --shard", () => {
    const IN_SHARD = "tests/e2e/cli-web.test.js";
    const listed = [IN_SHARD, "tests/e2e/cli-dev.test.js"];
    const VITEST = resolve("node_modules/vitest/vitest.mjs");

    it("passes vitest exactly the shard and the evals exclusion, in order", () => {
      const { child, marker, status } = launch("root", { available: true, files: ["--shard=1/2"] });
      expect(status).toBe(0);
      expect(marker).toBeUndefined();
      expect(child.args).toEqual([VITEST, "run", "--shard=1/2", "--exclude", "**/sourcevision-evals/evals.test.js"]);
    });

    it("appends the bind exclusions after the evals exclusion when no bind is possible", () => {
      const { child } = launch("root", { files: ["--shard=2/2"], listed });
      expect(child.args).toEqual([
        VITEST, "run", "--shard=2/2", "--exclude", "**/sourcevision-evals/evals.test.js",
        "--exclude", "**/tests/e2e/cli-start.test.js",
        "--exclude", "**/tests/e2e/cli-start-two-projects.test.js",
        "--exclude", "**/tests/e2e/cli-web.test.js",
        "--exclude", "**/tests/e2e/mcp-transport.test.js",
      ]);
    });

    it("names only the excluded files vitest lists in the shard, and still excludes them all", () => {
      const { marker, child, list, status } = launch("root", { files: ["--shard=2/2"], listed });
      expect(status).toBe(0);
      expect(list.args).toEqual(expect.arrayContaining(["list", "--filesOnly", "--json", "--shard=2/2"]));
      // Listed before the bind exclusions, so the shard is the one that runs.
      expect(list.args).not.toContain("**/" + IN_SHARD);
      expect(marker.files).toEqual([IN_SHARD]);
      // Both halves exclude the same files, so they split the same set.
      for (const file of ["tests/e2e/cli-start.test.js", "tests/e2e/mcp-transport.test.js", IN_SHARD]) {
        expect(child.args).toContain("**/" + file);
      }
    });

    it("runs a required shard that holds none of the files needing a bind", () => {
      const result = launch("root", { required: true, files: ["--shard", "1/2"], listed: ["tests/e2e/cli-dev.test.js"] });
      expect(result.status).toBe(0);
      expect(result.marker).toBeUndefined();
      expect(result.child.args).toContain("**/tests/e2e/mcp-transport.test.js");
    });

    it("refuses a required shard that holds one", () => {
      const result = launch("root", { required: true, files: ["--shard=2/2"], listed });
      expect(result.status).toBe(1);
      expect(result.marker.files).toEqual([IN_SHARD]);
      expect(result.child).toBeUndefined();
    });
  });
});
