/**
 * Loaded into `ndx work`: hench is replaced by a process that writes each
 * signal it gets to `NDX_T_LOG`. It is done `NDX_T_CLEAN_UP_MS` after the first
 * one; without that it never ends by itself. With `NDX_T_AT_START`, `ndx work`
 * gets that signal while it is still starting hench.
 */
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

const originalSpawn = childProcess.spawn;

const DOUBLE = `
  const { appendFileSync } = require("node:fs");
  const note = (line) => appendFileSync(process.env.NDX_T_LOG, line + "\\n");
  let isStopping = false;
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(name, () => {
    note(name);
    if (isStopping || !process.env.NDX_T_CLEAN_UP_MS) return;
    isStopping = true;
    setTimeout(() => { note("cleaned up"); process.exit(1); }, Number(process.env.NDX_T_CLEAN_UP_MS));
  });
  setInterval(() => {}, 1000);
  note("pid " + process.pid);
`;

childProcess.spawn = function patchedSpawn(command, args = [], options) {
  if (Array.isArray(args) && /[\\/]hench[\\/]dist[\\/]cli[\\/]index\.js$/.test(String(args[0]))) {
    const env = { ...(options?.env ?? process.env), NODE_OPTIONS: "" };
    const child = originalSpawn.call(this, command, ["-e", DOUBLE], { ...options, env });
    if (env.NDX_T_AT_START) process.kill(process.pid, env.NDX_T_AT_START);
    return child;
  }
  return originalSpawn.call(this, command, args, options);
};
syncBuiltinESMExports();
