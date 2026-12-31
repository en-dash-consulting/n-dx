/**
 * What each AI is told so that a call reaches nothing but the text it is given.
 *
 * A vendor's command turns on its tools, the MCP servers and hooks in the
 * person's settings, and the project's settings, unless told otherwise. What
 * was typed is somebody's words, so every one of them is off for the call. When
 * that can't be told for certain, {@link CantReadHere} is thrown and the
 * command is never given the text. A call to an API has none of them.
 *
 * Tried on 2026-12-31 against Claude Code 2.1.336 and codex-cli 0.180.0, each
 * with a stand-in for its API and traps for hooks, servers, skills and `notify`.
 * With `gpt-5.5` alone Codex still offers `apply_patch`, which can write nothing
 * and shows no file, but does say whether a guessed line is in one.
 *
 * @module web/server/app/closed-call
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  DEFAULT_EXECUTION_POLICY, codexConfigMcpServerNames, codexUserConfigPath, execCli, isCliNotFoundError, resolveVendorCliEnv,
} from "@n-dx/llm-client";
import type { CompletionRequest, ExecutionPolicy, LLMConfig, LLMVendor } from "@n-dx/llm-client";

/** This AI can't be kept to the text on this computer, so it was not asked. */
export class CantReadHere extends Error {
  /** `ai` is its name, as a person knows it. */
  constructor(readonly ai: string, why: string) {
    super(why);
    this.name = "CantReadHere";
  }
}

/** The part of a request that keeps `vendor` to its text, in the folder it will run in. */
export async function closedCall(
  vendor: LLMVendor, llmConfig: LLMConfig, cwd: string,
): Promise<Pick<CompletionRequest, "cliFlags" | "policy">> {
  switch (vendor) {
    case "claude": return { cliFlags: CLAUDE_CLOSED };
    case "codex": return { policy: CODEX_READS_ONLY, cliFlags: await codexClosed(llmConfig, cwd) };
    case "google":
    case "local": return {};
  }
}

/**
 * In place of Claude Code's own system prompt, under which the model believes
 * it has tools. One line, which every platform's shell can carry.
 */
const SYSTEM = "You read one request about a product and reply with one JSON object. You have no tools.";

/** Hooks, plugins and skills come from the setting sources, so none of those either. */
const CLAUDE_CLOSED = [
  "--system-prompt", SYSTEM, "--tools", "", "--strict-mcp-config", "--setting-sources=", "--disable-slash-commands",
  "--no-session-persistence",
];

const CODEX_READS_ONLY: ExecutionPolicy = {
  ...DEFAULT_EXECUTION_POLICY, sandbox: "read-only", approvals: "never", networkAccess: false, writableRoots: [], allowedCommands: [],
};

/**
 * Codex has no "no tools". Without its shell and its code mode, no tool left
 * can read a file; plugins and apps bring servers of their own; `notify` and
 * hooks are the person's own programs, which it would hand the text to.
 */
const CODEX_CLOSED = [
  "features.shell_tool=false", "features.code_mode_host=false", "features.view_image=false", "features.apps=false",
  "features.plugins=false", "features.hooks=false", "notify=[]", "skills.include_instructions=false", 'web_search="disabled"',
];

/** The person's own instructions for Codex. It sends them with every call, and no setting leaves them out. */
const CODEX_SENDS_ALONG = ["AGENTS.override.md", "AGENTS.md"];

const LIST_TIMEOUT_MS = 10_000;

/**
 * The person's own settings stay, since they can name the provider the text has
 * to go to. So each MCP server in them is turned off by its name, and Codex is
 * asked whether that left any on: a server can come from elsewhere too.
 */
async function codexClosed({ codex }: LLMConfig, cwd: string): Promise<string[]> {
  const env = resolveVendorCliEnv({ vendor: "codex", codex });
  const settings = codexUserConfigPath(env);
  if (CODEX_SENDS_ALONG.some((name) => existsSync(join(dirname(settings), name)))) {
    throw new CantReadHere("Codex", "it would send the person's own AGENTS.md with the text");
  }
  const serversOff = serversIn(settings).map((name) => `mcp_servers.${name}.enabled=false`);
  const flags = [...CODEX_CLOSED, ...serversOff].flatMap((setting) => ["-c", setting]);

  const command = codex?.cli_path ?? "codex";
  const listed = await execCli(command, [...flags, "mcp", "list", "--json"], { cwd, env, timeout: LIST_TIMEOUT_MS });
  // No Codex at all is a model that did not answer, not one that can't be told what to leave out.
  if (!listed.launched || isCliNotFoundError(listed.stderr, command)) throw listed.error ?? new Error("Codex did not start");
  if (!allOff(listed.stdout)) throw new CantReadHere("Codex", "it did not say that every MCP server is off");
  return flags;
}

function serversIn(settings: string): string[] {
  try {
    const names = existsSync(settings) ? codexConfigMcpServerNames(readFileSync(settings, "utf-8")) : [];
    if (names.every((name) => /^[\w-]+$/.test(name))) return names;
  } catch {
    // Settings that can't be read could name a server that then stays on.
  }
  throw new CantReadHere("Codex", "the MCP servers in its settings can't all be turned off");
}

/** Codex answered with its servers and none of them is on. Its text can hold secrets, so it goes nowhere else. */
function allOff(listed: string): boolean {
  try {
    const servers: unknown = JSON.parse(listed);
    return Array.isArray(servers) && servers.every((server) => (server as { enabled?: unknown } | null)?.enabled === false);
  } catch {
    return false;
  }
}

/** The settings are checked strictly, so a version that does not know one of them refuses the call and says so. */
export function doesNotKnowASetting(message: string): boolean {
  return /unknown configuration field|unexpected argument|unknown option/i.test(message);
}
