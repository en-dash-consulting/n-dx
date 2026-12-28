#!/usr/bin/env node
// Thin wrapper — delegates to the sourcevision CLI via the same resolution logic as cli.js
import { createRequire } from "module";
import { existsSync } from "fs";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";
import { spawn } from "child_process";
import {
  createChildProcessTracker,
  installTrackedChildProcessHandlers,
} from "../child-lifecycle.js";
import { suppressKnownDeprecations } from "@n-dx/llm-client";

suppressKnownDeprecations();

const BIN_DIR = dirname(fileURLToPath(import.meta.url));
const MONOREPO_ROOT = resolve(BIN_DIR, "../../..");
// Core's own launcher. Sourcevision finds this install's rex through it
// (packages/sourcevision/src/analyzers/rex-cli.ts); under pnpm's store no rex
// sits beside sourcevision, so without it the PRD is not read. Set over any
// inherited value, as cli.js does for its children.
const CORE_CLI = join(BIN_DIR, "..", "cli.js");
const _require = createRequire(import.meta.url);

let script = join(MONOREPO_ROOT, "packages/sourcevision/dist/cli/index.js");
if (!existsSync(script)) {
  try { script = _require.resolve("@n-dx/sourcevision/dist/cli/index.js"); } catch {}
}

const tracker = createChildProcessTracker();
const signalHandlers = installTrackedChildProcessHandlers({
  tracker,
  signals: ["SIGINT", "SIGTERM", "SIGHUP"],
});
const child = tracker.register(spawn(process.execPath, [script, ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, NDX_CLI_PATH: CORE_CLI, N_DX_CLI_PATH: CORE_CLI },
}));

child.on("close", async (code) => {
  signalHandlers.dispose();
  await tracker.cleanup();
  process.exit(code ?? 1);
});
