/**
 * What the app was asked to do at launch.
 *
 *   --project <dir> | --project=<dir>   (or NDX_DESKTOP_PROJECT)
 *       Start the hub for this directory when none is running, and register
 *       it with a running hub that does not list it yet.
 *   --hub-port <n> | --hub-port=<n>     (or NDX_DESKTOP_HUB_PORT)
 *       The port to look for, or start, a hub on when `hub.pid` names none.
 *       For tests against an isolated `NDX_HOME`.
 *   NDX_BIN                              The `ndx` binary to spawn (default: `ndx` on PATH).
 *
 * `pnpm desktop -- --project ~/code/app` passes the flags through to Electron.
 */

import { isAbsolute, resolve } from "node:path";

import { isPort } from "./home.js";

export interface LaunchOptions {
  projectDir: string | null;
  hubPort: number | null;
  ndxBin: string;
  /** Flags that could not be used, each named; printed once at start. */
  problems: string[];
}

export interface LaunchEnv {
  NDX_DESKTOP_PROJECT?: string;
  NDX_DESKTOP_HUB_PORT?: string;
  NDX_BIN?: string;
}

function flagValue(argv: readonly string[], name: string): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === `--${name}`) return argv[i + 1];
    if (arg.startsWith(`--${name}=`)) return arg.slice(name.length + 3);
  }
  return undefined;
}

export function parseLaunchOptions(argv: readonly string[], env: LaunchEnv, cwd: string): LaunchOptions {
  const problems: string[] = [];

  const rawProject = flagValue(argv, "project") ?? env.NDX_DESKTOP_PROJECT;
  let projectDir: string | null = null;
  if (rawProject !== undefined) {
    if (rawProject === "" || rawProject.startsWith("--")) problems.push("--project needs a directory");
    else projectDir = isAbsolute(rawProject) ? rawProject : resolve(cwd, rawProject);
  }

  const rawPort = flagValue(argv, "hub-port") ?? env.NDX_DESKTOP_HUB_PORT;
  let hubPort: number | null = null;
  if (rawPort !== undefined) {
    const parsed = /^\d+$/.test(rawPort) ? Number(rawPort) : NaN;
    if (isPort(parsed)) hubPort = parsed;
    else problems.push(`--hub-port must be a port number, got "${rawPort}"`);
  }

  return { projectDir, hubPort, ndxBin: env.NDX_BIN || "ndx", problems };
}
