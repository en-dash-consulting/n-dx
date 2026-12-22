/**
 * Whether this process is forbidden to run macOS's `/bin/ps` at all.
 *
 * `ps` is setuid, and a Seatbelt sandbox refuses to exec a setuid binary: the
 * spawn itself fails with EPERM, before `ps` runs. `readProcessIdentity`
 * (src/hub/process-identity.ts) needs its start time on macOS, so inside such
 * a sandbox every real read answers null, and the hub signals no adopted pid.
 * Hench's own sandbox is one, as is the one an assistant runs commands in.
 *
 * Deliberately narrow: only the refused exec counts. A `ps` that runs and
 * exits non-zero, prints nothing or times out is a read that should have
 * worked, and a test asking here must still fail on it.
 */

import { spawnSync } from "node:child_process";

export function psExecRefused(): boolean {
  if (process.platform !== "darwin") return false;
  const result = spawnSync("/bin/ps", ["-o", "lstart=", "-p", String(process.pid)], { stdio: "ignore", timeout: 5_000 });
  return (result.error as NodeJS.ErrnoException | undefined)?.code === "EPERM";
}
