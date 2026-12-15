/**
 * A stand-in test worker for tests/integration/hermetic-worker-dirs.test.js:
 * applies the harness's worker env, then prints, as JSON, the per-worker
 * directories and files it created and whether each exists, and exits. The
 * parent checks they are gone once this process has exited.
 */
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { installWorkerEnv } from "../../hermetic-harness.mjs";

installWorkerEnv();

const codexHome = process.env.CODEX_HOME;
const gitConfig = process.env.GIT_CONFIG_GLOBAL;
process.stdout.write(JSON.stringify({
  tmpdir: tmpdir(),
  codexHome,
  codexHomeExists: existsSync(codexHome),
  gitConfig,
  gitConfigExists: existsSync(gitConfig),
}));
