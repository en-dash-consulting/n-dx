/**
 * The sandbox gate, as the dashboard reports it.
 *
 * hench refuses an unattended run where no OS sandbox is usable (every run on
 * Windows) unless the user turned the sandbox off for this machine. Every
 * dashboard start is unattended, so without this the user meets the gate as a
 * run that exits at once. This module answers for the gate before a start,
 * recognises it in a finished run's output, and makes the one change the gate
 * offers: `"sandbox": { "mode": "off" }` in the user's `.n-dx.local.json`.
 *
 * The setting is read and written only in that file, which git does not
 * track; a repository cannot switch the sandbox off, here or in hench.
 */

import {
  LLM_VENDOR,
  detectSandboxBackend,
  locateSandboxSwitch,
  resolveSandboxSetting,
  writeSandboxMode,
  type SandboxBackend,
  type SandboxSetting,
} from "@n-dx/llm-client";

/** What a client needs to explain the gate and offer the change. */
export interface SandboxGateInfo {
  /** Why no sandbox is usable, as the backend probe put it. */
  reason: string;
  /** Absolute path of the project's `.n-dx.local.json`. */
  localFile: string;
  /** Whether that file is on disk; turning the sandbox off creates it otherwise. */
  fileExists: boolean;
  /** True when git tracks that file: the dashboard cannot make the change. */
  tracked: boolean;
  /** The JSON the change adds. */
  snippet: string;
  /** The terminal command that makes the same change. */
  command: string;
  /** The environment variable that does it for one command. */
  env: string;
}

export interface SandboxGateDeps {
  setting?: SandboxSetting;
  backend?: SandboxBackend;
  cli?: string;
  isLocalConfigTracked?: (projectDir: string) => boolean;
}

/**
 * The gate an unattended run in `projectDir` would stop at, or null when it
 * would not: the sandbox is usable, or the user turned it off.
 */
export function sandboxGateFor(projectDir: string, deps: SandboxGateDeps = {}): SandboxGateInfo | null {
  const setting = deps.setting ?? resolveSandboxSetting(projectDir);
  if (setting.mode === "off") return null;
  const backend = deps.backend ?? detectSandboxBackend();
  if (backend.available) return null;
  const where = locateSandboxSwitch(projectDir, { cli: deps.cli, isLocalConfigTracked: deps.isLocalConfigTracked });
  return { reason: backend.reason ?? "no backend", ...where };
}

/** Whether hench applies the gate: to the API loop, and to the Claude CLI, which n-dx confines itself. */
export function sandboxGateApplies(vendor: string, provider: string): boolean {
  return provider === "api" || vendor === LLM_VENDOR.CLAUDE;
}

/** The sentence both the refusal and a stopped run's failure lead with. */
export function sandboxGateMessage(gate: SandboxGateInfo): string {
  return (
    `Runs started from the dashboard are unattended, and an unattended run executes agent commands inside an OS sandbox. ` +
    `None is usable here: ${gate.reason}. Nothing was started.`
  );
}

/** What to do about it, naming the file and the command. */
export function sandboxGateHint(gate: SandboxGateInfo): string {
  if (gate.tracked) {
    return (
      `${gate.localFile} is tracked by git, so a sandbox setting there is ignored. ` +
      `Untrack it, or start the run from a terminal with ${gate.env} set, or run the task attended from a terminal.`
    );
  }
  return (
    `Turn the sandbox off on this machine (the button here, or '${gate.command}' in a terminal), ` +
    `which sets ${gate.snippet} in ${gate.localFile}${gate.fileExists ? "" : " and creates that file"}; ` +
    `agent commands then run with your full user permissions. Or run the task attended from a terminal.`
  );
}

/** The 409 body for a start the gate would stop. */
export function sandboxGateRefusal(gate: SandboxGateInfo): Record<string, unknown> {
  return { error: sandboxGateMessage(gate), hint: sandboxGateHint(gate), sandboxGate: gate };
}

/** hench's gate stop, as its CLI prints it (`Error [sandbox gate]: …`). */
export function isSandboxGateOutput(output: string): boolean {
  return /^Error \[sandbox gate\]/m.test(output);
}

export { writeSandboxMode };
