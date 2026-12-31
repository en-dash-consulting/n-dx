/**
 * When an AI can't be kept to the text it is given, and what is looked at to
 * tell. See `closed-call.ts`.
 *
 * @module web/server/app/cant-read
 */

import { existsSync, readFileSync } from "node:fs";
import { userInfo } from "node:os";
import type { LLMConfig } from "@n-dx/llm-client";

/** This AI can't be kept to the text on this computer, so it was not asked. */
export class CantReadHere extends Error {
  /** `ai` is its name, as a person knows it. `why` goes in the log, so it holds nothing that was read. */
  constructor(readonly ai: string, why: string) {
    super(why);
    this.name = "CantReadHere";
  }
}

export interface CallPlace {
  llmConfig: LLMConfig;
  projectDir: string;
  /** Put before each path of a setting for the whole computer. Only a test sets it. */
  machine?: string;
}

/** What a file says, or null when there is none. One that can't be read throws. */
export function textOf(path: string): string | null {
  return existsSync(path) ? readFileSync(path, "utf-8") : null;
}

/** What a company set on this Mac for `app`, for everybody and for this person. It is there or not: its text is not plain. */
export function isSetByCompanyOnMac(app: string, machine: string): boolean {
  const folder = `${machine}/Library/Managed Preferences`;
  return process.platform === "darwin" && [folder, `${folder}/${userInfo().username}`].some((at) => existsSync(`${at}/${app}.plist`));
}
