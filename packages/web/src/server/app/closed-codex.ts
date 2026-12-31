/**
 * Codex, kept to the text it is given. See `closed-call.ts`.
 *
 * @module web/server/app/closed-codex
 */

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  DEFAULT_EXECUTION_POLICY, codexConfigAssignments, codexUserConfigPath, resolveVendorCliEnv,
  type CompletionRequest, type ExecutionPolicy,
} from "@n-dx/llm-client";
import { readSidecarCodexProvider } from "../sidecar/codex-provider.js";
import { CantReadHere, isSetByCompanyOnMac, onlyNeeded, textOf, type CallPlace } from "./cant-read.js";

const READS_ONLY: ExecutionPolicy = {
  ...DEFAULT_EXECUTION_POLICY, sandbox: "read-only", approvals: "never", networkAccess: false, writableRoots: [], allowedCommands: [],
};

/**
 * None of the person's settings are loaded: they can add servers, programs,
 * instructions and reports. What is left is what Codex does by itself. It has
 * no "no tools", but without its shell and its code mode no tool left can read
 * a file; plugins and apps bring servers of their own; a snapshot runs the
 * person's shell files; the project's two keep it to its own empty folder; and
 * the last two report nothing of it.
 */
const CLOSED = [
  "--ignore-user-config", "--ignore-rules", "--ephemeral",
  ...settings([
    "features.shell_tool=false", "features.code_mode_host=false", "features.view_image=false", "features.apps=false",
    "features.plugins=false", "features.hooks=false", "features.memories=false", "features.shell_snapshot=false",
    "notify=[]", "skills.include_instructions=false", 'web_search="disabled"', 'history.persistence="none"',
    "project_doc_max_bytes=0", "project_root_markers=[]", "analytics.enabled=false", 'otel.metrics_exporter="none"',
  ]),
];

/** The person's own instructions for Codex. It sends them with every call, and no setting leaves them out. */
const SENDS_ALONG = ["AGENTS.override.md", "AGENTS.md"];

/** What the call keeps of the person's environment besides what any command needs. */
const OWN = /^(CODEX_HOME|CODEX_API_KEY|CODEX_ACCESS_TOKEN|CODEX_CA_CERTIFICATE|OPENAI_\w+)$/i;

/** They send OpenAI's own calls somewhere else, which this call would not know of. */
const SAYS_WHERE = new Set(["openai_base_url", "chatgpt_base_url"]);

export function codexClosed({ llmConfig: { codex }, machine = "" }: CallPlace): Pick<CompletionRequest, "cliFlags" | "env" | "policy"> {
  const env = resolveVendorCliEnv({ vendor: "codex", codex });
  const config = codexUserConfigPath(env);
  if (SENDS_ALONG.some((name) => says(join(dirname(config), name)))) {
    throw new CantReadHere("Codex", "it would send the person's own AGENTS.md with the text");
  }
  if (hasCompanyRules(dirname(config), machine)) {
    throw new CantReadHere("Codex", "settings for the whole computer apply to every call");
  }
  const provider = providerIn(config, env);
  return { policy: READS_ONLY, cliFlags: [...CLOSED, ...provider.flags], env: { ...onlyNeeded(env, OWN), ...provider.env } };
}

/** Whether a file says anything. One that can't be read may. */
function says(path: string): boolean {
  try {
    return textOf(path) !== null;
  } catch {
    return true;
  }
}

/** The one thing kept of the person's settings: who the text goes to, and where their sign-in is. */
function providerIn(config: string, env: NodeJS.ProcessEnv): { flags: string[]; env: Record<string, string> } {
  try {
    const values = codexConfigAssignments(textOf(config) ?? "");
    if (![...values.keys()].some((path) => SAYS_WHERE.has((JSON.parse(path) as string[]).at(-1)!))) {
      const { flags, env: keys } = readSidecarCodexProvider(env);
      const store = values.get('["cli_auth_credentials_store"]');
      if (store === undefined) return { flags, env: keys };
      const [, , named] = /^(["'])(\w+)\1$/.exec(store) ?? [];
      if (named) return { flags: [...flags, ...settings([`cli_auth_credentials_store="${named}"`])], env: keys };
    }
  } catch {
    // The reason can hold what the settings say.
  }
  throw new CantReadHere("Codex", "who its calls go to can't be told from its settings for certain");
}

/** Codex loads these with every call, whatever else it is told. */
function hasCompanyRules(home: string, machine: string): boolean {
  const folder = machine + (process.platform === "win32" ? `${process.env.ProgramData ?? "C:\\ProgramData"}\\OpenAI\\Codex` : "/etc/codex");
  // The second is what a company sent with the person's account.
  return ["managed_config.toml", "cloud-config-bundle-cache.json"].some((name) => existsSync(join(home, name)))
    || isSetByCompanyOnMac("com.openai.codex", machine)
    || ["config.toml", "requirements.toml", "managed_config.toml"].some((name) => existsSync(join(folder, name)));
}

function settings(each: string[]): string[] {
  return each.flatMap((setting) => ["-c", setting]);
}
