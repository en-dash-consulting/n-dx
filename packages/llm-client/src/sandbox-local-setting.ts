/**
 * The sandbox switch in the user's `.n-dx.local.json`, for the callers that
 * tell a user where it is and offer to set it: hench's gate for unattended
 * runs, `ndx work`'s terminal offer and the dashboard's.
 *
 * `resolveSandboxSetting` reads `sandbox.mode` only from places a repository
 * cannot write. This module is the other half: it names the file a user would
 * edit and writes the one key as n-dx's own save, so a run that starts next
 * does not refuse it as an unreviewed change.
 *
 * @module llm-client/sandbox-local-setting
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolveLayout } from "./layout.js";
import { writeConfigUnlessHeld } from "./protected-config-record.js";
import { isLocalConfigTracked } from "./repo-trust.js";
import { SANDBOX_MODE_ENV, type OsSandboxMode } from "./sandbox.js";

/** Where the sandbox switch lives for one project, and how to set it. */
export interface SandboxSwitchLocation {
  /** Absolute path of the project's `.n-dx.local.json`. */
  localFile: string;
  /** Whether that file is on disk now; setting the switch creates it otherwise. */
  fileExists: boolean;
  /** True when git tracks that file: a setting there is ignored, and nothing is written. */
  tracked: boolean;
  /** The JSON a user would add by hand. */
  snippet: string;
  /** The command that writes it. */
  command: string;
  /** The environment variable that does the same for one command. */
  env: string;
}

/**
 * Describe the sandbox switch for `projectDir`.
 *
 * @param cli  The command name the user types (`ndx`, or a configured `cli.name`).
 */
export function locateSandboxSwitch(
  projectDir: string,
  options: { cli?: string; isLocalConfigTracked?: (projectDir: string) => boolean } = {},
): SandboxSwitchLocation {
  const localFile = resolveLayout(projectDir).localConfigFile;
  return {
    localFile,
    fileExists: existsSync(localFile),
    tracked: (options.isLocalConfigTracked ?? ((dir) => isLocalConfigTracked(dir, { evenIfAbsent: true })))(projectDir),
    snippet: '"sandbox": { "mode": "off" }',
    command: `${options.cli ?? "ndx"} config sandbox.mode off .`,
    env: `${SANDBOX_MODE_ENV}=off`,
  };
}

/**
 * The ways past the gate that stops an unattended run where no sandbox is
 * usable, one per line, each saying exactly what to type or where to write.
 */
export function sandboxGateWaysForward(where: SandboxSwitchLocation, platform: NodeJS.Platform = process.platform): string[] {
  const file = where.fileExists ? `${where.localFile} (it exists)` : `${where.localFile} (the command creates it)`;
  const lines = [
    "Run attended: start the task without --auto, --loop or --epic-by-epic, and stay with it.",
    where.tracked
      ? `Turn the sandbox off for one command: set ${where.env} in the environment. ` +
        `(${where.localFile} is tracked by git, so a sandbox setting there is ignored.)`
      : `Turn the sandbox off on this machine: ${where.command}\n` +
        `    That sets ${where.snippet} in ${file}. Git does not track that file. ` +
        `Agent commands then run with your full user permissions.`,
  ];
  if (!where.tracked) lines.push(`Turn the sandbox off for one command only: set ${where.env} in the environment.`);
  if (platform === "linux") lines.push("Install the sandbox: bubblewrap (bwrap), with user namespaces enabled.");
  return lines;
}

export interface SandboxModeWrite {
  /** Absolute path of the local file written. */
  localFile: string;
  /** True when the file did not exist before this write. */
  created: boolean;
}

/**
 * Set `sandbox.mode` in the project's `.n-dx.local.json`, creating the file
 * when it is missing and keeping everything else in it.
 *
 * Throws, writing nothing, when git tracks the file (the setting would be
 * ignored and the write would land in the repository), when the file does not
 * parse, and — ConfigHeldError — while a run holds n-dx's config.
 */
export function writeSandboxMode(
  projectDir: string,
  mode: OsSandboxMode,
  options: { isLocalConfigTracked?: (projectDir: string) => boolean } = {},
): SandboxModeWrite {
  const where = locateSandboxSwitch(projectDir, options);
  if (where.tracked) {
    throw new Error(
      `${where.localFile} is tracked by git, so a sandbox setting there is ignored and nothing was written. ` +
        `Untrack it (git rm --cached), or set ${SANDBOX_MODE_ENV} in the environment.`,
    );
  }
  return writeConfigUnlessHeld(projectDir, [where.localFile], () => {
    const created = !existsSync(where.localFile);
    let data: Record<string, unknown> = {};
    if (!created) {
      // A file that does not parse is the user's to fix; overwriting it would
      // discard whatever else they keep there.
      const parsed: unknown = JSON.parse(readFileSync(where.localFile, "utf-8"));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error(`${where.localFile} is not a JSON object`);
      }
      data = parsed as Record<string, unknown>;
    }
    const section = data.sandbox && typeof data.sandbox === "object" && !Array.isArray(data.sandbox)
      ? (data.sandbox as Record<string, unknown>)
      : {};
    data.sandbox = { ...section, mode };
    writeFileSync(where.localFile, JSON.stringify(data, null, 2) + "\n", "utf-8");
    return { localFile: where.localFile, created };
  });
}
