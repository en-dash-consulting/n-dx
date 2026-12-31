/**
 * What each AI is told so that a call reaches nothing but the text it is given
 * and goes to nobody but the AI's own company.
 *
 * A vendor's command turns on its tools, the MCP servers, hooks, instructions
 * and reports in the person's settings, and the project's settings, unless told
 * otherwise. What was typed is somebody's words, so none of that is loaded for
 * the call. When that can't be told for certain, {@link CantReadHere} is thrown
 * and the command is never given the text. A call to an API has none of them.
 *
 * Tried on 2026-12-31 against Claude Code 2.1.336 and codex-cli 0.180.0, each
 * with a stand-in for its API and traps for all of it. With `gpt-5.5` alone
 * Codex still offers `apply_patch`, which can write nothing and shows no file,
 * but does say whether a guessed line is in one.
 *
 * What is left, and can't be turned off: both add what the computer is and the
 * empty folder they run in, and Claude Code adds the email address of whoever
 * is signed in, which goes to the company that has the account. Rules a company
 * sends with that account are known here once Claude Code or Codex has kept
 * them, so the first call after they were set is made with them. Rules in the
 * Windows registry can't be seen from here.
 *
 * @module web/server/app/closed-call
 */

import type { CompletionRequest, LLMVendor } from "@n-dx/llm-client";
import type { CallPlace } from "./cant-read.js";
import { claudeClosed } from "./closed-claude.js";
import { codexClosed } from "./closed-codex.js";

/** The part of a request that keeps the command of `vendor` to its text. */
export function closedCall(vendor: LLMVendor, place: CallPlace): Pick<CompletionRequest, "cliFlags" | "env" | "policy"> {
  switch (vendor) {
    case "claude": return claudeClosed(place);
    case "codex": return codexClosed(place);
    case "google":
    case "local": return {};
  }
}

/**
 * Data for a prompt, as JSON. In the text it gets, Claude Code sends along the
 * file after an `@`, and Codex the skill after a `$`. Written as JSON's own
 * escapes they mean the same to the model and nothing to the command.
 */
export function asData(value: unknown): string {
  return JSON.stringify(value).replaceAll("@", "\\u0040").replaceAll("$", "\\u0024");
}

/** Whether a command would find something to fetch in the text. */
export function namesSomething(prompt: string): boolean {
  return /[@$]/.test(prompt);
}

/** The settings are checked strictly, so a version that does not know one of them refuses the call and says so. */
export function doesNotKnowASetting(message: string): boolean {
  return /unknown configuration field|unexpected argument|unknown option/i.test(message);
}
