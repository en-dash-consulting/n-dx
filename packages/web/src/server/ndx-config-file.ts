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
import { writeOwnConfig, type ConfigWriteOutcome } from "./config-write-gate.js";
import { isRecord } from "../shared/index.js";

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

/** One leaf a save changed: set to `value`, or removed. */
interface ConfigEdit {
  path: string[];
  value?: unknown;
  remove?: true;
}

/** The leaves `after` changes relative to `before`; objects are walked, anything else is a leaf. */
function configEdits(before: Record<string, unknown>, after: Record<string, unknown>, path: string[] = []): ConfigEdit[] {
  const edits: ConfigEdit[] = [];
  for (const [key, value] of Object.entries(after)) {
    const prior = before[key];
    if (isRecord(value) && isRecord(prior)) edits.push(...configEdits(prior, value, [...path, key]));
    else if (!Object.hasOwn(before, key) || JSON.stringify(prior) !== JSON.stringify(value)) {
      edits.push({ path: [...path, key], value });
    }
  }
  for (const key of Object.keys(before)) {
    if (!Object.hasOwn(after, key)) edits.push({ path: [...path, key], remove: true });
  }
  return edits;
}

/** Apply `edits` to `target` in place, creating the objects a path needs. */
function applyConfigEdits(target: Record<string, unknown>, edits: readonly ConfigEdit[]): Record<string, unknown> {
  for (const edit of edits) {
    let node = target;
    for (const key of edit.path.slice(0, -1)) {
      if (!isRecord(node[key])) node[key] = {};
      node = node[key] as Record<string, unknown>;
    }
    const leaf = edit.path[edit.path.length - 1];
    if (edit.remove) delete node[leaf];
    else node[leaf] = edit.value;
  }
  return target;
}

function saveNdxConfig(configPath: string, config: Record<string, unknown>): void {
  writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n", "utf-8");
}

/**
 * Write the project config back whole, preserving every key the caller left
 * in place. Recorded as n-dx's own write, so the next run does not take it for
 * one a process outliving the last run made.
 *
 * While a run holds n-dx's config the save is deferred (config-write-gate.ts):
 * what this save changed is kept and redone on the file the run leaves, so a
 * second save made meanwhile is not overwritten by this one's stale copy.
 */
export function writeNdxConfig(projectDir: string, config: Record<string, unknown>): ConfigWriteOutcome {
  const configPath = resolveLayout(projectDir).configFile;
  const edits = configEdits(readNdxConfig(projectDir), config);
  return writeOwnConfig(
    projectDir,
    [configPath],
    () => saveNdxConfig(configPath, config),
    () => saveNdxConfig(configPath, applyConfigEdits(readNdxConfig(projectDir), edits)),
  );
}
