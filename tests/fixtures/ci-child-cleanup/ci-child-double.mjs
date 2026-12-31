/**
 * Fixture: fake CI subprocess double used by cli-ci-child-cleanup.test.js.
 *
 * When any node spawn inside ndx ci is redirected here, this script:
 *   1. Records its PID to the shared JSONL file so the test can track it.
 *   2. Behaves according to NDX_TEST_CI_MODE:
 *      - "success" (default) — exits 0 after a short delay
 *      - "hang"              — blocks indefinitely (ignores SIGTERM so the
 *                             parent must escalate to SIGKILL)
 *
 * Every double, the hang-mode grandchild included, also tells the test whether
 * it is still running without the test signalling its recorded PID, which by
 * teardown may name another process (Windows reuses freed PIDs within seconds).
 * In the PID file's directory it rewrites `beat-<pid>` on every tick, leaves
 * `exited-<pid>` when it exits on its own, and exits once `stop` appears.
 */

import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";

const pidFile = process.env.NDX_TEST_CI_PID_FILE;
const mode = process.env.NDX_TEST_CI_MODE ?? "success";
const GRANDCHILD = "docs-build-grandchild";

const kind = process.argv[2] === "docs:build" ? "docs-build" : process.argv[2] === GRANDCHILD ? GRANDCHILD : "ci-tool";

function recordPid(record) {
  if (!pidFile) return;

  appendFileSync(
    pidFile,
    `${JSON.stringify(record)}\n`,
    "utf8",
  );
}

/** Beat until the test writes the stop file; see the header. */
function beat() {
  if (!pidFile) return;
  const dir = dirname(pidFile);
  process.on("exit", () => writeFileSync(join(dir, `exited-${process.pid}`), ""));
  let count = 0;
  const tick = () => {
    if (existsSync(join(dir, "stop"))) process.exit(0);
    writeFileSync(join(dir, `beat-${process.pid}`), String(++count));
  };
  tick();
  setInterval(tick, 50);
}

beat();

if (kind === GRANDCHILD) {
  // Recorded by its parent, which knows its PID first; it only beats.
} else {
  recordPid({ pid: process.pid, argv: process.argv.slice(2), mode, kind });

  if (mode === "hang") {
    if (kind === "docs-build") {
      // The Windows docs-build path is shell-backed (`cmd.exe` → node), so this
      // makes the real CI shutdown test prove taskkill /T reaches below that
      // tracked shell child as well as its direct Node process.
      const grandchild = spawn(process.execPath, [import.meta.filename, GRANDCHILD], {
        stdio: "ignore",
      });
      recordPid({
        pid: grandchild.pid,
        argv: [GRANDCHILD],
        mode,
        kind: GRANDCHILD,
        parentPid: process.pid,
      });
    }

    process.on("SIGTERM", () => {
      // Deliberately ignore graceful termination so parent must escalate to SIGKILL.
    });
  } else {
    // "success" — exit quickly with a minimal JSON body so runCapture parses fine.
    setTimeout(() => {
      process.stdout.write(JSON.stringify({ ok: true }));
      process.exit(0);
    }, 50);
  }
}
