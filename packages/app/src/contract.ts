/**
 * What a project's server sends the desktop app, and what the app can ask it
 * to do.
 *
 * Two identical copies exist: `packages/web/src/shared/app-contract.ts` for
 * the server and `packages/app/src/contract.ts` for the pages, because the
 * pages import no `@n-dx/*` package. `tests/unit/app-contract-parity.test.js`
 * fails when they differ. This file has types and constants only.
 *
 * Every string here that a person can read is plain American English and
 * names no command, file path or internal term.
 */

/** Raised when a page written for the last number could no longer read the answer. */
export const APP_CONTRACT = 1;

/** Under the project's own address: `/p/<id>/api/app/state` through the hub. */
export const APP_STATE_PATH = "/api/app/state";
/** `POST /api/app/act/<name>` with the act's arguments as the JSON body. */
export const APP_ACT_PATH = "/api/app/act/";
/** Where the pages themselves are served. */
export const APP_PAGES_PATH = "/app/";

/* ------------------------------------------------------------ the state */

/**
 * The kinds of record, each named for what a newcomer would call it:
 * part = area, ability = capability, rule = constraint, request = change,
 * step = task, code = zone, save = commit. review and problem are what the
 * quick review and the review pass recorded on a run.
 */
export const APP_KINDS = [
  "project", "part", "ability", "rule", "request", "step", "review", "problem", "run", "save",
  "code", "finding", "check", "assistant", "use", "running", "leftover",
] as const;
export type AppKind = (typeof APP_KINDS)[number];

export interface AppNode {
  /** Stable between answers: the record's own id wherever it has one. */
  id: string;
  kind: AppKind;
  label: string;
  /** The kind's fields, as `packages/app/src/domain/schema.ts` declares them. */
  [field: string]: unknown;
}

export interface AppEdge {
  kind: string;
  from: string;
  to: string;
}

/** Why a project has no plan these pages can show, when that won't pass by itself. Its dashboard is where it goes on. */
export type Planless = "not set up" | "no plan" | "older plan";

/** Something the server could not read. The pages say so, so an empty list never reads as good news. */
export interface AppGap {
  about: "plan" | "runs" | "logs" | "usage" | "code" | "computer" | "history";
  /** What is missing and why, in a sentence or two. */
  said: string;
  /** Only about the plan. Without it, or with a value the pages don't know, the plan just can't be read right now. */
  why?: Planless;
}

export interface AppState {
  contract: typeof APP_CONTRACT;
  /** Changes whenever anything below does. Also the ETag, so an unchanged answer is a 304. */
  version: string;
  /** The server's clock, ISO 8601. The pages count days and minutes from this. */
  now: string;
  nodes: AppNode[];
  edges: AppEdge[];
  gaps: AppGap[];
  /** What this server can do for this project right now. A button for anything else is not drawn. */
  can: AppActName[];
  /** Records left out so the answer stays small, by kind: only older kept requests, so far. */
  more: Partial<Record<AppKind, number>>;
}

/** A line of what was agreed, and who can say whether it is so. */
export interface AgreedLine {
  said: string;
  /** "test" only when a passing test is recorded for this line. Otherwise it is the person's to check. */
  by: "test" | "you" | "not yet";
  /** The person ticked it. */
  seen?: boolean;
}

/** The project's own app, when it has a command that starts it. */
export interface TryIt {
  state: "stopped" | "starting" | "running" | "failed";
  /** Set while it is running, and only a local address. */
  url?: string;
  /** Why it did not start, in one sentence. */
  said?: string;
}

/**
 * Where a kept change is. "here": only in this folder. "pushed": on the
 * project's shared copy. "unknown": that could not be told. Never a claim
 * about who can see it: n-dx does not publish.
 */
export type WhereItIs = "here" | "pushed" | "unknown";

/* ------------------------------------------------------------- the acts */

/** What n-dx understood, before anything is saved. */
export interface Draft {
  label: string;
  /** What will be different, in one or two sentences, said to the person. */
  plain: string;
  /** How anybody will know it is finished. Never empty. */
  done: string[];
  /** The steps it would be built in. */
  plan: string[];
  /** The part of the product it changes, by id, when that is clear. */
  part?: string;
  /** True when it repairs something that does not work as it should, false when it is something new. Left out when that is not clear. */
  fix?: boolean;
  /** What was taken for granted because the answers left it open, in one sentence. Shown with the plan, and kept with the request. */
  assumed?: string;
}

/** One question whose answer would change the plan. */
export interface Asking {
  ask: string;
  why: string;
  picks: string[];
}

/** What a person answered, and what they were asked. */
export interface Answered {
  question?: string;
  answer: string;
}

export type Reading =
  | { of: "draft"; draft: Draft }
  | { of: "asking"; asking: Asking }
  /** A question, not something to build. */
  | { of: "answer"; said: string }
  /** The same thing is here already. */
  | { of: "already"; id: string };

/** An unsaved file, and the version of it the page showed. */
export interface FileShown {
  path: string;
  fingerprint: string;
  /** Another version prepared in git that saving this one replaces. Only ever from a refusal that said so. */
  staged?: string;
  /** Their version from before it changed while the project's own check ran, for `my-version-back`. Only ever from a refusal. */
  mine?: string;
}

/** Unsaved files that can be saved in the project from the page, and what there is to say of them. */
export interface ToSave {
  files: FileShown[];
  /** Further ones that are not listed. */
  more?: number;
  said?: string;
}

/** The arguments of every act. An act whose arguments are wrong is refused and changes nothing. */
export interface AppActs {
  /**
   * Reads what somebody typed. Saves nothing. One model call. `question` is the one asked that `answer` answers, and
   * `before` holds the ones answered before it, oldest first. After two answers it asks nothing more: it drafts a best guess.
   */
  read: { said: string; before?: Answered[]; question?: string; answer?: string };
  /**
   * Saves a draft as a request, and starts it when `build` is true. When it is saved and can't be built, the refusal
   * has its `id`, and its ways are those of `build-now` for it. Without a draft, what was typed is kept as an idea
   * nobody has agreed on yet. `before`, `question` and `answer` are as in `read`. A `question` without its `answer`
   * is left for later: it stays open on the request.
   */
  save: { said: string; before?: Answered[]; question?: string; answer?: string; draft?: Draft; build?: boolean };
  /**
   * Answers the open question, or says how anybody will know an idea is finished. `question` is the one `answer`
   * answers, as the page showed it, and is always sent with it. When another one is open by now, or somebody else
   * settled it another way, nothing is saved.
   */
  agree: { id: string; done?: string[]; question?: string; answer?: string };
  /**
   * Puts a request in a part. `fix` is as in a draft: the refusal asks for it when it matters and nobody said.
   * `fixes` is the ability or rule kept in that part that it repairs. The refusal offers the likeliest, and with `all`
   * every one; any of them is taken. Where somebody else put it in another part, it stays there.
   */
  "sort-into": { id: string; part: string; fix?: boolean; fixes?: string; all?: boolean };
  "build-sooner": { id: string };
  /** `without` accepts one named risk, for this build only. */
  "build-now": { id: string; without?: BuildRisk[] };
  "stop-build": { id: string };
  "carry-on": { id: string };
  /** Says a line of what was agreed is so, or takes that back. */
  tick: { id: string; line: number; seen: boolean };
  keep: { id: string };
  /** Takes a result or a kept change out. It is set aside, never thrown away. */
  "put-back": { id: string };
  /** Brings what was set aside back, as it was. */
  "bring-back": { id: string };
  /** Puts the person's own files that a build changed back as they were. What stands there now is kept as well. */
  "files-back": { id: string };
  /** Says those files are fine as they are now, and lets go of the copy. */
  "files-fine": { id: string };
  /**
   * Saves these files in the project as the page showed them, in the person's own name, and nothing else. `id` is the
   * request they are for. One that changed since is refused, and the refusal has a way to save it as it is now.
   */
  "save-files": { id: string; files: FileShown[] };
  /**
   * Puts the person's version of these files back after they changed while the project's own check ran, and saves nothing.
   * `fingerprint` is of the changed version, and `mine` is as the refusal of `save-files` gave it.
   */
  "my-version-back": { id: string; files: Array<{ path: string; fingerprint: string; mine: string }> };
  "ask-tweak": { id: string; said: string };
  "try-it": { id: string };
  "stop-trying": Record<string, never>;
  "fix-finding": { id: string };
  "mark-fine": { id: string };
  "limit-week": { most: number | null };
  "correct-project": { field: "summary" | "users" | "runsOn"; said: string };
  "correct-part": { id: string; label?: string; one?: string; leftOut?: boolean };
  "add-part": { label: string; one: string };
}
export type AppActName = keyof AppActs;

/** What can stand between a request and its build, each with a way on from the page that says so. */
export type BuildRisk = "unsaved-work" | "no-tests" | "blocked";
export type Need = BuildRisk | "trust" | "sign-in" | "plan-limit" | "busy" | "changed-since";

/** A way on. `act` is offered as a button; `open` is a page of the app. */
export type WayOn =
  | {
      label: string;
      act: AppActName;
      args: Record<string, unknown>;
      /** What the person should know before pressing it. The page shows it beside the button as it is. */
      note?: string;
    }
  | { label: string; open: string };

export type ActReply =
  | { ok: true; /** The request it made or changed. */ id?: string; reading?: Reading }
  | {
      ok: false;
      /** What was sent is saved as this request; only its build did not start. Without it, nothing was changed. */
      id?: string;
      /** Why not, in one or two sentences a newcomer understands. Never a command to run. */
      said: string;
      needs?: Need;
      /** Of a build that is refused over unsaved files: those that can be saved first. None is chosen for the person. */
      canSave?: ToSave;
      /** The first is the one to press. Empty only when there is nothing the person can do. */
      ways: WayOn[];
    };
