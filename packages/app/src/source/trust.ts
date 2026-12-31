import type { Live } from "./live.js";

/*
 * WHAT A PROJECT MAY DO ON THIS COMPUTER, AND WHICH OF ITS SETTINGS CHANGED
 * SINCE THE LAST BUILD. Neither is in the contract: the dashboard has the same
 * routes (packages/web/src/server/routes-trust.ts and routes-hench.ts). Both
 * are only read here until a person allows them, and what is allowed is what
 * was shown: its digest or its token goes along. The `error` and `hint` of a
 * reply hold commands, process ids and paths, so they are never taken in.
 */
export const TRUST_PATH = "/api/trust";
export const TRUST_ACCEPT_PATH = "/api/trust/accept";
export const CHANGES_PATH = "/api/hench/config/changes";
export const CHANGES_ACCEPT_PATH = "/api/hench/config/accept";

/** One way the project's settings are wider than normal. The project wrote what is in `message` and `values`. */
export interface Finding {
  code: string;
  message: string;
  values: string[];
}

const STATES = ["baseline", "trusted", "untrusted", "changed"] as const;
export interface Trust {
  /** "untrusted" was never allowed, and "changed" was allowed with other settings. "baseline" needs no allowing. */
  state: (typeof STATES)[number];
  /** What stands for exactly these settings. */
  digest: string;
  findings: Finding[];
  /** When it was allowed, if that is known. */
  trustedAt?: string;
}

export interface Changes {
  /** The files that changed, from the project's own folder. */
  paths: string[];
  /** Something may have changed and nobody can tell what. */
  lost: boolean;
  /** What stands for exactly these changes. */
  token: string;
}

type Rec = Record<string, unknown>;
const recordOf = (body: unknown): Rec => (body && typeof body === "object" ? body as Rec : {});
const text = (value: unknown) => (typeof value === "string" ? value : "");

/** Everything that isn't said to be harmless counts, however it is written. */
function findingIn(body: unknown): Finding[] {
  const { code, severity, message, values } = recordOf(body);
  if (severity === "info") return [];
  return [{ code: text(code), message: text(message), values: Array.isArray(values) ? values.map(String) : [] }];
}

function trustIn(body: unknown): Trust | undefined {
  const { digest, findings, trustedAt, ...rest } = recordOf(body), state = STATES.find((s) => s === rest["state"]);
  if (!state || !text(digest) || !Array.isArray(findings)) return undefined;
  const wider = findings.flatMap(findingIn);
  // Nobody can be asked to allow something that isn't said.
  if (!wider.length && state !== "baseline") return undefined;
  const when = Number.isNaN(Date.parse(text(trustedAt))) ? {} : { trustedAt: text(trustedAt) };
  return { state, digest: text(digest), findings: wider, ...when };
}

/** A path from the root of a disk or a home folder is where n-dx keeps its own record, and names no setting. */
const isOutside = (path: string) => /^([\\/~]|[A-Za-z]:)/.test(path);

function changesIn(body: unknown): Changes | undefined {
  const { paths, recordLost, token } = recordOf(body);
  if (!Array.isArray(paths) || !paths.every((p) => typeof p === "string") || !text(token)) return undefined;
  return { paths, lost: recordLost === true || paths.some(isOutside), token: text(token) };
}

type Call = Live["call"];

/** Undefined when it can't be read, which is never the same as nothing to say. */
export async function readTrust(call: Call): Promise<Trust | undefined> {
  const reply = await call(TRUST_PATH);
  return reply?.status === 200 ? trustIn(reply.body) : undefined;
}
/** Undefined when it isn't known whether anything changed, as with a server that has no such route. */
export async function readChanges(call: Call): Promise<Changes | undefined> {
  const reply = await call(CHANGES_PATH);
  return reply?.status === 200 ? changesIn(reply.body) : undefined;
}

export type Allowed =
  | { of: "allowed"; trust: Trust }
  /** They were other settings by then, and nothing was recorded. */
  | { of: "changed" }
  /** An older server records whatever is there, so it can have allowed settings nobody saw. */
  | { of: "others"; trust: Trust }
  | { of: "failed" }
  /** Nobody knows whether it was done. */
  | { of: "unanswered" };

/** Allows the settings this digest stands for, and no others. */
export async function allow(call: Call, digest: string): Promise<Allowed> {
  const reply = await call(TRUST_ACCEPT_PATH, { digest });
  if (!reply) return { of: "unanswered" };
  if (reply.status === 409) return { of: "changed" };
  const trust = reply.status === 200 ? trustIn(reply.body) : undefined;
  if (trust?.state !== "trusted") return { of: "failed" };
  return { of: trust.digest === digest ? "allowed" : "others", trust };
}

export type Accepted =
  | { of: "accepted" }
  /** Other files changed by then. `changes` when the reply has the new list. */
  | { of: "changed"; changes?: Changes | undefined }
  | { of: "building" | "failed" | "unanswered" };

/** Accepts exactly the changes that were shown. */
export async function acceptChanges(call: Call, { paths, token }: Changes): Promise<Accepted> {
  const reply = await call(CHANGES_ACCEPT_PATH, { paths, token });
  if (!reply) return { of: "unanswered" };
  const { code, accepted, remaining } = recordOf(reply.body);
  if (reply.status === 409 && code === "config-changed-again") return { of: "changed", changes: changesIn(reply.body) };
  if (reply.status === 409 && code === "run-in-progress") return { of: "building" };
  // An empty `accepted` is no failure: the files are back as they were.
  if (reply.status !== 200 || !Array.isArray(accepted)) return { of: "failed" };
  return { of: Array.isArray(remaining) && remaining.length ? "changed" : "accepted" };
}
