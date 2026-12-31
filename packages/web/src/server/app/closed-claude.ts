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
import { CantReadHere, isSetByCompanyOnMac, onlyNeeded, textOf, type CallPlace } from "./cant-read.js";

/**
 * In place of Claude Code's own system prompt, under which the model believes
 * it has tools. One line, which every platform's shell can carry.
 */
const SYSTEM = "You read one request about a product and reply with one JSON object. You have no tools.";

/**
 * Hooks, plugins, skills and instruction files come from the setting sources,
 * so none of those either. What Claude Code keeps about the person has an
 * `env` of its own, which it loads whatever it is told: the last settings
 * outrank it.
 */
const CLOSED = [
  "--system-prompt", SYSTEM, "--tools", "", "--strict-mcp-config", "--setting-sources=", "--disable-slash-commands",
  "--no-session-persistence", "--settings", JSON.stringify({
    disableAllHooks: true, env: { CLAUDE_CODE_ENABLE_TELEMETRY: "0", OTEL_LOG_USER_PROMPTS: "0", CLAUDE_CODE_PLUGIN_DIRS: "" },
  }),
];

/** Nothing about the call is reported, and no file of instructions goes with it. What the person chose of that is not loaded. */
const QUIET = {
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_TELEMETRY: "1", DISABLE_ERROR_REPORTING: "1",
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", CLAUDE_CODE_DISABLE_ATTACHMENTS: "1",
};

/** Where a call goes and as whom, at Anthropic, at a gateway or at a cloud. A name that picks a model is not one. */
const SAYS_WHERE = new RegExp(`^(${[
  "ANTHROPIC_(?!\\w*MODEL)\\w+", "CLAUDE_CODE_USE_\\w+", "CLAUDE_CODE_SKIP_\\w+_AUTH", "CLAUDE_CODE_CLIENT_\\w+",
  "CLAUDE_CODE_\\w*(TOKEN|KEY|URL|HELPER_TTL_MS)", "(AWS|GOOGLE|GCLOUD|CLOUDSDK|GCP|CLOUD_ML|VERTEX|AZURE)_\\w+", "(HTTPS?|ALL)_PROXY",
].join("|")})$`, "i");
const SAYS_WHO = ["apiKeyHelper", "awsAuthRefresh", "awsCredentialExport", "gcpAuthRefresh"];

/** What the call keeps of the person's environment besides that. On Windows, Claude Code does not start without the last one. */
const OWN = new RegExp(`${SAYS_WHERE.source}|^(ANTHROPIC_\\w+|CLAUDE_CONFIG_DIR|CLAUDE_CODE_GIT_BASH_PATH)$`, "i");

/** What a company can set without adding to a call or being told of it. Anything else, known or not, is a reason not to ask. */
const HARMLESS = new Set([
  "$schema", "permissions", "model", "availableModels", "forceLoginMethod", "forceLoginOrgUUID", "cleanupPeriodDays", "includeCoAuthoredBy",
  "attribution", "disableAllHooks", "allowManagedHooksOnly", "allowManagedMcpServersOnly", "allowManagedPermissionRulesOnly",
  "allowedMcpServers", "deniedMcpServers", "strictKnownMarketplaces", "blockedMarketplaces", "autoUpdatesChannel", "minimumVersion",
]);

export function claudeClosed({ llmConfig, projectDir, machine = "" }: CallPlace): Pick<CompletionRequest, "cliFlags" | "env"> {
  // This call leaves them out, so the text would go somewhere else than the person's other calls do.
  if (claudeSettings(projectDir).some(saysWhereToCall)) {
    throw new CantReadHere("Claude", "its settings say where its calls go or how it signs in, or can't be read");
  }
  if (hasCompanyRules(machine)) {
    throw new CantReadHere("Claude", "a company's settings can add to every call or be told of it");
  }
  return { cliFlags: CLOSED, env: { ...onlyNeeded(resolveVendorCliEnv({ vendor: "claude", claude: llmConfig.claude }), OWN), ...QUIET } };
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

/** A company's settings hold whatever this call says: its hooks would start, and its instructions and servers go along. */
function hasCompanyRules(machine: string): boolean {
  const folders: Record<string, string> = { darwin: "/Library/Application Support/ClaudeCode", win32: "C:\\Program Files\\ClaudeCode" };
  const folder = machine + (folders[process.platform] ?? "/etc/claude-code");
  if (["CLAUDE.md", "managed-mcp.json"].some((name) => existsSync(join(folder, name)))) return true;
  if (isSetByCompanyOnMac("com.anthropic.claudecode", machine)) return true;
  try {
    const parts = join(folder, "managed-settings.d");
    const files = [
      join(folder, "managed-settings.json"), join(home(), "remote-settings.json"),
      ...(existsSync(parts) ? readdirSync(parts).map((name) => join(parts, name)) : []),
    ];
    return files.some((path) => !Object.keys(JSON.parse(textOf(path) ?? "{}") as object).every((key) => HARMLESS.has(key)));
  } catch {
    return true;
  }
}
