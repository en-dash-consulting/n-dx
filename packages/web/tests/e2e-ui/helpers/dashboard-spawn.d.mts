import type { ChildProcess } from "node:child_process";

export function spawnDashboardServer(
  webCli: string,
  dir: string,
  port: number,
  opts?: { cwd?: string; env?: NodeJS.ProcessEnv },
): ChildProcess;
