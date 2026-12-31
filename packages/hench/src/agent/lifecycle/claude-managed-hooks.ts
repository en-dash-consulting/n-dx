/**
 * Claude's managed (policy) settings, which `--setting-sources` cannot turn
 * off: they load for every session, and their hooks run commands after a
 * tool call even in a session with no shell. The quick review's fix session
 * promises to run nothing, so it starts only when no managed settings file
 * defines a hook.
 *
 * Settings delivered by MDM or by the server are not files hench can read;
 * this check covers the managed settings files and their drop-in directory.
 *
 * @module hench/agent/lifecycle/claude-managed-hooks
 */

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

/** Where Claude Code reads its managed settings file, per platform. */
export function managedSettingsDir(platform: NodeJS.Platform = process.platform): string {
  if (platform === "darwin") return "/Library/Application Support/ClaudeCode";
  if (platform === "win32") return "C:\\Program Files\\ClaudeCode";
  return "/etc/claude-code";
}

function hasHooks(settings: unknown): boolean {
  if (!settings || typeof settings !== "object") return false;
  const hooks = (settings as { hooks?: unknown }).hooks;
  if (!hooks || typeof hooks !== "object") return false;
  return Object.values(hooks).some((matchers) => !Array.isArray(matchers) || matchers.length > 0);
}

function isMissing(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR";
}

/**
 * Why a session with no commands cannot be promised here, or undefined when
 * it can: a managed settings file defines a hook, or one cannot be read (and
 * so might).
 */
export async function claudeManagedHooks(dir: string = managedSettingsDir()): Promise<string | undefined> {
  const files = [join(dir, "managed-settings.json")];
  const dropIns = join(dir, "managed-settings.d");
  try {
    for (const name of (await readdir(dropIns)).sort()) {
      if (name.endsWith(".json")) files.push(join(dropIns, name));
    }
  } catch (err) {
    if (!isMissing(err)) return `could not read ${dropIns}: ${(err as Error).message}`;
  }
  for (const file of files) {
    let text: string;
    try {
      text = await readFile(file, "utf-8");
    } catch (err) {
      if (isMissing(err)) continue;
      return `could not read ${file}: ${(err as Error).message}`;
    }
    let settings: unknown;
    try {
      settings = JSON.parse(text);
    } catch (err) {
      return `could not parse ${file}: ${(err as Error).message}`;
    }
    if (hasHooks(settings)) return `the managed Claude settings in ${file} define hooks, which run commands`;
  }
  return undefined;
}
