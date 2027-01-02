/**
 * Loaded into `ndx work`: hench is replaced by a process that only waits, and
 * stdin claims to be a terminal so the Ctrl-C question can be asked.
 */
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

const originalSpawn = childProcess.spawn;

childProcess.spawn = function patchedSpawn(command, args = [], options) {
  if (Array.isArray(args) && /[\\/]hench[\\/]dist[\\/]cli[\\/]index\.js$/.test(String(args[0]))) {
    const waiting = "process.stdout.write('HENCH-WAITING\\n'); setInterval(() => {}, 1000);";
    // The option only has to reach `ndx work` itself, not this stand-in.
    const env = { ...(options?.env ?? process.env), NODE_OPTIONS: "" };
    return originalSpawn.call(this, command, ["-e", waiting], { ...options, env });
  }
  return originalSpawn.call(this, command, args, options);
};
syncBuiltinESMExports();

Object.defineProperty(process.stdin, "isTTY", { value: true });
