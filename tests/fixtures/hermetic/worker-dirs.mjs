/**
 * A stand-in test worker for tests/integration/hermetic-worker-dirs.test.js:
 * applies the harness's worker env, then prints, as JSON, the per-worker
 * directories it created and whether each exists, and exits. The parent checks
 * they are gone once this process has exited.
 */
import { existsSync } from "node:fs";
import { installWorkerEnv } from "../../hermetic-harness.mjs";

installWorkerEnv();

const codexHome = process.env.CODEX_HOME;
process.stdout.write(JSON.stringify({ codexHome, codexHomeExists: existsSync(codexHome) }));
