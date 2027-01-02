/**
 * When an AI can't be kept to the text it is given, and what every command is
 * given and looked at for. See `closed-call.ts`.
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

/** What a file says, or null when there is none or it is blank. One that can't be read throws. */
export function textOf(path: string): string | null {
  // `trim` takes the mark some editors put before Unicode text too.
  return (existsSync(path) && readFileSync(path, "utf-8").trim()) || null;
}

/** What any command needs: to be found and start, to find the person's folders, and to reach the network the way it always does. */
const NEEDED = new RegExp(`^(${[
  "PATH", "PATHEXT", "COMSPEC", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "OS", "HOME", "HOMEDRIVE", "HOMEPATH", "USERPROFILE", "USERNAME",
  "USER", "LOGNAME", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "PROGRAMFILES.*", "PROGRAMW6432", "TMPDIR", "TEMP", "TMP", "TZ", "LANG",
  "LC_\\w+", "XDG_\\w+", "DBUS_SESSION_BUS_ADDRESS", "HTTPS?_PROXY", "ALL_PROXY", "NO_PROXY", "SSL_CERT_FILE", "SSL_CERT_DIR",
  "NODE_EXTRA_CA_CERTS",
].join("|")})$`, "i");

/**
 * The environment a command gets: what {@link NEEDED} names, and what `own`
 * does. A variable can add a plugin, an instruction or a report, and the next
 * version can have more of them, so one nobody here knows is left out.
 */
export function onlyNeeded(env: NodeJS.ProcessEnv, own: RegExp): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => NEEDED.test(name) || own.test(name)));
}

/** What a company set on this Mac for `app`, for everybody and for this person. It is there or not: its text is not plain. */
export function isSetByCompanyOnMac(app: string, machine: string): boolean {
  const folder = `${machine}/Library/Managed Preferences`;
  return process.platform === "darwin" && [folder, `${folder}/${userInfo().username}`].some((at) => existsSync(`${at}/${app}.plist`));
}
