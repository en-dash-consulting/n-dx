/**
 * The shared, git-tracked project config file, read and written whole by the
 * settings routes that edit one section of it.
 *
 * This is the file alone: the gitignored `.n-dx.local.json` overlay is not
 * merged in. Read it here for anything about to be *written back*, so a write
 * never flattens the local overlay's values into the shared file;
 * `readEffectiveNdxConfig` (effective-agent-config.ts) is the read for
 * anything the user should *see*.
 *
 * @module web/server/ndx-config-file
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolveLayout } from "@n-dx/llm-client";
import { writeOwnConfig } from "./config-write-gate.js";

/** The project config, or an empty object when the file is absent or does not parse. */
export function readNdxConfig(projectDir: string): Record<string, unknown> {
  const configPath = resolveLayout(projectDir).configFile;
  if (!existsSync(configPath)) return {};
  try {
    return JSON.parse(readFileSync(configPath, "utf-8"));
  } catch {
    return {};
  }
}

/**
 * Write the project config back whole, preserving every key the caller left
 * in place. Recorded as n-dx's own write, so the next run does not take it for
 * one a process outliving the last run made.
 *
 * While a run holds n-dx's config the save is refused with
 * ConfigHeldByRunError and nothing is written (config-write-gate.ts); the
 * route answers 409.
 */
export function writeNdxConfig(projectDir: string, config: Record<string, unknown>): void {
  const configPath = resolveLayout(projectDir).configFile;
  writeOwnConfig(projectDir, [configPath], () =>
    writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n", "utf-8"));
}
