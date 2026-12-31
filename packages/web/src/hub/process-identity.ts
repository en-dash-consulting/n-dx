/**
 * Which process a pid names right now, so the hub can tell an adopted server
 * from an unrelated process that reused its pid.
 *
 * An identity is an opaque string, compared for equality only, read by one
 * fixed source per platform so two readings are always comparable:
 *
 * - **Linux** — the start time in `/proc/<pid>/stat` (field 22, clock ticks
 *   since boot). No exec; unique per pid for the life of the boot.
 * - **macOS** — the start time from `/bin/ps -o lstart=`, plus lsof's
 *   process group, command and working directory. The lsof fields alone are
 *   the same for two Node children of one group and directory, so the start
 *   time is what tells a reused pid apart. Mapped files (lsof's `txt`, the
 *   executable among them) are left out: a running process can map more of
 *   them, as Node can on its first outgoing fetch. Hench's Seatbelt profile
 *   refuses to exec `ps` (it is setuid): there the identity is null, and the
 *   hub never signals that pid.
 * - **Windows** — PowerShell's `Get-Process` start time.
 * - **Anything else** — `ps -o lstart=,args=`.
 *
 * `null` means the identity could not be read: the process is gone, or the
 * reader was refused or timed out. A caller that cannot identify a pid must
 * not signal it.
 *
 * @module web/hub/process-identity
 */

import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { exec } from "./exec-gateway.js";

const READ_TIMEOUT_MS = 5_000;
const LSOF_PATH = "/usr/sbin/lsof";
const PS_PATH = "/bin/ps";

/** Field 22 of a `/proc/<pid>/stat` line. `comm` may hold spaces and parentheses, so count from the last `)`. */
export function parseProcStartTime(stat: string): string | null {
  const close = stat.lastIndexOf(")");
  if (close < 0) return null;
  // Fields after `comm` start at field 3 (state); starttime is field 22.
  const startTime = stat.slice(close + 1).trim().split(/\s+/)[19];
  return startTime && /^\d+$/.test(startTime) ? startTime : null;
}

/**
 * The identity part of lsof's `-F gcn` output for one process: its group,
 * command and working directory lines. Null without a command or an absolute
 * working directory (lsof puts its error text there when it cannot read one).
 */
export function parseLsofIdentity(text: string): string | null {
  const lines = text.split("\n");
  const group = lines.find((line) => line.startsWith("g"));
  const command = lines.find((line) => line.startsWith("c"));
  const cwd = lines[lines.indexOf("fcwd") + 1];
  return group && command && cwd?.startsWith("n/") ? [group, command, cwd].join("\n") : null;
}

/**
 * The macOS identity from `ps -o lstart=` and lsof's `-F gcn` output, or null
 * when either is missing: a start time alone would not catch a pid reused
 * within the same second, and lsof alone not a reused pid in one group.
 */
export function darwinIdentity(startTime: string | null, lsof: string | null): string | null {
  const start = startTime?.trim();
  const facts = lsof === null ? null : parseLsofIdentity(lsof);
  return start && facts !== null ? `darwin:${start}\n${facts}` : null;
}

/** Run `cmd` and give its trimmed stdout, or null when it did not run cleanly or printed nothing. */
async function stdoutOf(cmd: string, args: string[]): Promise<string | null> {
  const result = await exec(cmd, args, { cwd: tmpdir(), timeout: READ_TIMEOUT_MS });
  if (result.exitCode !== 0 || result.error) return null;
  const out = result.stdout.trim();
  return out === "" ? null : out;
}

/** The identity of the process `pid` names now, or null when it cannot be read. */
export async function readProcessIdentity(pid: number): Promise<string | null> {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  switch (process.platform) {
    case "linux": {
      let stat: string;
      try {
        stat = await readFile(`/proc/${pid}/stat`, "utf8");
      } catch {
        return null; // gone, or not ours to read: either way, unidentified
      }
      const startTime = parseProcStartTime(stat);
      return startTime === null ? null : `linux:${startTime}`;
    }
    case "darwin": {
      const [startTime, lsof] = await Promise.all([
        stdoutOf(PS_PATH, ["-o", "lstart=", "-p", String(pid)]),
        stdoutOf(LSOF_PATH, ["-b", "-w", "-a", "-p", String(pid), "-d", "cwd", "-F", "gcn"]),
      ]);
      return darwinIdentity(startTime, lsof);
    }
    case "win32": {
      const out = await stdoutOf("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().Ticks`,
      ]);
      return out !== null && /^\d+$/.test(out) ? `win32:${out}` : null;
    }
    default: {
      const out = await stdoutOf("ps", ["-o", "lstart=,args=", "-p", String(pid)]);
      return out === null ? null : `ps:${out}`;
    }
  }
}
