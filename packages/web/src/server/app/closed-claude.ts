/**
 * Claude Code, kept to the text it is given. See `closed-call.ts`.
 *
 * @module web/server/app/closed-claude
 */

import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { resolveVendorCliEnv, type CompletionRequest } from "@n-dx/llm-client";
import { isRecord } from "../../shared/index.js";
import { CantReadHere, isSetByCompanyOnMac, textOf, type CallPlace } from "./cant-read.js";

/**
 * In place of Claude Code's own system prompt, under which the model believes
 * it has tools. One line, which every platform's shell can carry.
 */
const SYSTEM = "You read one request about a product and reply with one JSON object. You have no tools.";

/** Hooks, plugins, skills and instruction files come from the setting sources, so none of those either. */
const CLOSED = [
  "--system-prompt", SYSTEM, "--tools", "", "--strict-mcp-config", "--setting-sources=", "--disable-slash-commands",
  "--no-session-persistence",
];

/** What a person turned on to be told of their own sessions can hold what was typed. */
const REPORTS = /^(OTEL_|CLAUDE_CODE_ENABLE_TELEMETRY$)/i;

/** Where a call goes and as whom. A setting that picks a model is not one. */
const SAYS_WHERE = /^(ANTHROPIC_(?!\w*MODEL)|CLAUDE_CODE_USE_|(HTTPS?|ALL)_PROXY$)/i;
const SAYS_WHO = ["apiKeyHelper", "awsAuthRefresh", "awsCredentialExport", "gcpAuthRefresh"];

export function claudeClosed({ llmConfig, projectDir, machine = "" }: CallPlace): Pick<CompletionRequest, "cliFlags" | "env"> {
  // This call leaves them out, so the text would go somewhere else than the person's other calls do.
  if (claudeSettings(projectDir).some(saysWhereToCall)) {
    throw new CantReadHere("Claude", "its settings say where its calls go or how it signs in, or can't be read");
  }
  if (hasCompanyRules(machine)) {
    throw new CantReadHere("Claude", "a company's settings add instructions or programs to every call");
  }
  const env = resolveVendorCliEnv({ vendor: "claude", claude: llmConfig.claude });
  for (const name of Object.keys(env)) if (REPORTS.test(name)) delete env[name];
  return { cliFlags: CLOSED, env };
}

const home = (): string => process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");

/** The settings a call of this project would have. */
export function claudeSettings(projectDir: string): string[] {
  return [join(home(), "settings.json"), ...["settings.json", "settings.local.json"].map((name) => join(projectDir, ".claude", name))];
}

function saysWhereToCall(path: string): boolean {
  try {
    const text = textOf(path);
    if (text === null) return false;
    const settings: unknown = JSON.parse(text);
    if (!isRecord(settings)) return true;
    const names = Object.keys(isRecord(settings.env) ? settings.env : {});
    return SAYS_WHO.some((key) => settings[key] !== undefined) || names.some((name) => SAYS_WHERE.test(name));
  } catch {
    return true;
  }
}

/** A company's settings hold whatever this call says, so its hooks would start and its instructions go along. */
function hasCompanyRules(machine: string): boolean {
  const folders: Record<string, string> = { darwin: "/Library/Application Support/ClaudeCode", win32: "C:\\Program Files\\ClaudeCode" };
  const folder = machine + (folders[process.platform] ?? "/etc/claude-code");
  if (existsSync(join(folder, "CLAUDE.md")) || isSetByCompanyOnMac("com.anthropic.claudecode", machine)) return true;
  try {
    const parts = join(folder, "managed-settings.d");
    const files = [
      join(folder, "managed-settings.json"), join(home(), "remote-settings.json"),
      ...(existsSync(parts) ? readdirSync(parts).map((name) => join(parts, name)) : []),
    ];
    return files.some((path) => /"(hooks|policyHelper)"\s*:/.test(textOf(path) ?? ""));
  } catch {
    return true;
  }
}
