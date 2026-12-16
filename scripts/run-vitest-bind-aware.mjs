import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const VITEST_BIN = resolve(ROOT_DIR, "node_modules/vitest/vitest.mjs");

async function canBindLoopback() {
  return await new Promise((resolvePromise) => {
    const server = createServer();
    const finish = (ok) => {
      server.removeAllListeners();
      resolvePromise(ok);
    };

    server.once("error", () => finish(false));
    server.listen(0, "127.0.0.1", () => {
      server.close(() => finish(true));
    });
  });
}

// Like the isolation split, scan for fixture calls so a new pure server test
// runs by default. A missed helper runs its test and can never hide a failure.
function webServerFixtures() {
  const dir = resolve(ROOT_DIR, "packages/web/tests/integration/server");
  return readdirSync(dir, { recursive: true })
    .filter(file => file.endsWith(".test.ts") &&
      /(?:\.listen|\b(?:startRouteTestServer|startFakeOAuthMcpServer))\s*\(/.test(readFileSync(resolve(dir, file), "utf8")))
    .map(file => "tests/integration/server/" + file.split(sep).join("/"))
    .sort();
}

function excludesForProfile(profile) {
  switch (profile) {
    case "root":
      return [
        "tests/e2e/cli-start.test.js",
        "tests/e2e/cli-start-two-projects.test.js",
        "tests/e2e/cli-web.test.js",
        "tests/e2e/mcp-transport.test.js",
      ];
    case "web":
      return [
        ...webServerFixtures(),
        "tests/integration/smart-add-dispatch.test.ts",
        "tests/integration/ws-health-integration.test.ts",
      ];
    case "sourcevision":
      return ["tests/e2e/cli-serve.test.ts"];
    default:
      return [];
  }
}

const profile = process.argv[2] ?? "default";
const passthroughArgs = process.argv.slice(3);
const bindAvailable = await canBindLoopback();

const vitestArgs = ["run", ...passthroughArgs];

// The sourcevision eval gate makes real LLM calls and is documented to run only
// via `pnpm gauntlet:evals` (it is also excluded from `pnpm gauntlet`). Keep it
// out of the default `pnpm test` gate. The pattern must be a glob — vitest's
// `--exclude` matches globs against absolute paths, so a bare relative path
// (no `**/` prefix) silently fails to match and the suite runs anyway.
if (profile === "root") {
  vitestArgs.push("--exclude", "**/sourcevision-evals/evals.test.js");
}

// Let Vitest separate positional filters from option values. Scope plain
// substrings (including root-policy and root-drift) to the requested files.
// For globs or unfamiliar selectors conservatively keep the full profile.
async function selectedFixtures(files, args) {
  if (!args.length || !files.length) return files;
  const { parseCLI } = await import("vitest/node");
  const { filter } = parseCLI(["vitest", "run", ...args]);
  const filters = filter.map(arg => arg.replaceAll("\\", "/").replace(/^\.\//, "").toLowerCase());
  if (!filters.length || !filters.every(f => /^[\w./-]+$/.test(f) && !f.includes(".."))) return files;
  return files.filter(file => filters.some(f => resolve(file).split(sep).join("/").toLowerCase().includes(f)));
}

// With `--shard`, the excluded files this shard would have run: those in
// vitest's own listing of the shard, taken before the bind exclusions. Every
// shard still excludes every file, so all shards split the same set and each
// remaining file runs in exactly one of them; only the report is per shard.
async function inShard(files, args) {
  if (!files.length) return files;
  const { parseCLI } = await import("vitest/node");
  const { shard } = parseCLI(["vitest", "run", ...args]).options;
  if (!shard) return files;
  const listed = spawnSync(process.execPath, [VITEST_BIN, "list", "--filesOnly", "--json", ...args], {
    cwd: process.cwd(),
    env: childEnv,
    encoding: "utf8",
    windowsHide: true,
  });
  if (listed.error) throw listed.error;
  if (listed.status !== 0) {
    throw new Error(`vitest list --shard=${shard} exited ${listed.status}:\n${listed.stderr}`);
  }
  const shardFiles = new Set(JSON.parse(listed.stdout).map(({ file }) => relative(process.cwd(), file).split(sep).join("/")));
  return files.filter(file => shardFiles.has(file));
}

// The probe is authoritative. A parent Vitest process may have been running
// a different profile or under different bind permissions.
const childEnv = { ...process.env };
delete childEnv.NDX_TEST_EXTRA_EXCLUDE;
const excludes = bindAvailable ? [] : await selectedFixtures(excludesForProfile(profile), passthroughArgs);
const reported = await inShard(excludes, vitestArgs.slice(1));
if (reported.length) {
  const marker = { profile, reason: "loopback unavailable", files: reported };
  console.log("test-gate: excluded=" + JSON.stringify(marker));
  if (childEnv.NDX_TEST_GATE_REQUIRED === "1") {
    console.log("[vitest-bind-aware] Required tests need local socket binding. Cannot run the complete selection.");
    process.exitCode = 1;
  } else {
    console.log("[vitest-bind-aware] Local socket bind unavailable. Excluding " + reported.length + " " + profile + " files.");
  }
}
if (excludes.length && !process.exitCode) {
  // Root has no projects. The package projects read their own excludes
  // from tests/vitest-isolation.mjs, overriding Vitest's CLI excludes.
  if (profile === "root") {
    for (const file of excludes) vitestArgs.push("--exclude", "**/" + file);
  } else {
    childEnv.NDX_TEST_EXTRA_EXCLUDE = excludes.join("\n");
  }
}

if (!process.exitCode) {
  const result = spawnSync(process.execPath, [VITEST_BIN, ...vitestArgs], {
    cwd: process.cwd(),
    env: childEnv,
    stdio: "inherit",
    windowsHide: true,
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
