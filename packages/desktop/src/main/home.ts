/**
 * The per-user n-dx directory and the hub's files in it.
 *
 * A hand-written twin of `resolveNdxHome` (packages/core/layout.js, canonical
 * in packages/llm-client/src/layout.ts): the desktop never imports an @n-dx
 * package. Lookup order: `$NDX_HOME`, `$N_DX_HOME`, `~/.ndx` when it is a
 * directory, `~/.n-dx` when it is, else `~/.ndx`.
 *
 * The hub writes `hub.pid` (`{ pid, port, startedAt }`) and reads its port from
 * `config.json` (`{ hub: { port } }`, default 3117) — packages/web/src/hub/registry.ts.
 */

import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const DEFAULT_HUB_PORT = 3117;
const MAX_PORT = 65535;

export interface HomeEnv {
  NDX_HOME?: string;
  N_DX_HOME?: string;
}

function isDirectory(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
}

export function resolveNdxHome(env: HomeEnv, home: string = homedir(), isDir: (path: string) => boolean = isDirectory): string {
  const override = env.NDX_HOME || env.N_DX_HOME;
  if (override) return override;
  const current = join(home, ".ndx");
  if (isDir(current)) return current;
  const legacy = join(home, ".n-dx");
  if (isDir(legacy)) return legacy;
  return current;
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf-8");
  } catch {
    return null;
  }
}

function readJson(path: string): unknown {
  const text = readText(path);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function isPort(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0 && (value as number) <= MAX_PORT;
}

/** The per-user token, or null when the hub runs without one. Never log the result. */
export function readAuthToken(ndxHome: string): string | null {
  const token = readText(join(ndxHome, "auth.token"))?.trim();
  return token ? token : null;
}

export interface HubPidRecord {
  pid: number;
  port: number;
}

/** The running hub as `hub.pid` records it, or null when absent or malformed. */
export function readHubPid(ndxHome: string): HubPidRecord | null {
  const raw = readJson(join(ndxHome, "hub.pid"));
  if (typeof raw !== "object" || raw === null) return null;
  const { pid, port } = raw as Record<string, unknown>;
  return Number.isInteger(pid) && (pid as number) > 0 && isPort(port) ? { pid: pid as number, port } : null;
}

/** `hub.port` from the per-user `config.json`, else 3117 — the port a new hub binds. */
export function readConfiguredHubPort(ndxHome: string): number {
  const raw = readJson(join(ndxHome, "config.json"));
  const port = (raw as { hub?: { port?: unknown } } | null)?.hub?.port;
  return isPort(port) ? port : DEFAULT_HUB_PORT;
}
