/**
 * What a build did, from its recorded progress events: the stages it reached
 * and a log in plain words. Pure.
 *
 * An event's own summary names paths, commands and models, so none of its text
 * is sent. Only what kind of thing happened, how many and how it went.
 *
 * @module web/server/app/run-log
 */

import { isAbsolute } from "node:path";

/** Every stage a step can reach, in the order the pages show them. */
export const STAGES = [
  "looking", "building", "reviewing", "fixing", "checking", "second opinion", "testing", "saving",
] as const;
export type Stage = (typeof STAGES)[number];

/** Log lines sent for one step. */
export const LOG_LINES_SENT = 40;

export type SecondOpinion = "reading" | "finished" | "failed";

export interface RunLog {
  /** Only stages something was recorded for. Tests that started and did not end are not in it. */
  stages: Set<Stage>;
  /** The stage of the latest thing recorded, the start of the tests included. A build can go back to an earlier one. */
  stage?: Stage;
  /** Newest last, as `"09:38:30 building: Changed 3 files"`. */
  lines: string[];
  /** When the AI that builds it last read or changed a file of the project. */
  workedAt?: string;
  /** How the pass by another assistant went, when one started. */
  secondOpinion?: SecondOpinion;
}

type Event = Record<string, unknown>;

interface Line {
  at: string;
  stage: Stage;
  said: string;
  /** Reads and edits that follow each other become one line that counts them. */
  counting?: { what: "read" | "changed"; files: number; paths: Set<string> };
}

/** `root` is the folder the build worked in: a file it wrote elsewhere is not part of the change. */
export function readLog(events: readonly Event[], root: string | null): RunLog {
  const stages = new Set<Stage>();
  const lines: Line[] = [];
  let stage: Stage = "looking";
  let secondOpinion: SecondOpinion | undefined;
  let workedAt: string | undefined;
  let changed = false;

  const say = (event: Event, at: Stage, said: string): void => {
    stage = at;
    stages.add(at);
    lines.push({ at: String(event.at ?? ""), stage: at, said });
  };
  /** About tests that did not run: the build did not get to them. */
  const sayNotTested = (event: Event, said: string): void => {
    lines.push({ at: String(event.at ?? ""), stage: "testing", said });
  };
  const count = (event: Event, at: Stage, what: "read" | "changed", files: number, path?: string): void => {
    const last = lines.at(-1);
    if (last?.counting?.what !== what || last.stage !== at) {
      say(event, at, "");
      lines.at(-1)!.counting = { what, files: 0, paths: new Set() };
    }
    const line = lines.at(-1)!;
    const counting = line.counting!;
    if (path !== undefined) counting.paths.add(path);
    // During a second opinion it can be the other assistant.
    if (secondOpinion !== "reading" && typeof event.at === "string") workedAt = event.at;
    counting.files = path === undefined ? counting.files + files : counting.paths.size;
    line.said = `${what === "read" ? "Read" : "Changed"} ${plural(counting.files, "file")}`;
  };

  for (const event of events) {
    const summary = typeof event.summary === "string" ? event.summary : "";
    switch (event.kind) {
      case "brief_loaded":
        say(event, "looking", "Read the request");
        break;
      case "files_read":
        count(event, stage, "read", countOf(event, "files") ?? 1);
        break;
      case "file_edited":
        if (isOutside(event.detail, root)) break;
        changed = true;
        count(event, stage === "looking" ? "building" : stage, "changed", 1, String(event.detail ?? ""));
        break;
      case "tests_run":
        if (event.ok !== true && summary.includes("did not run")) sayNotTested(event, "The tests were not run");
        else say(event, "testing", event.ok === true ? "The tests passed" : "The tests did not pass");
        break;
      case "retry":
        if (summary.startsWith("Re-running the test gate")) say(event, "testing", "Ran the tests again");
        else say(event, stage, "Tried again after a problem");
        break;
      case "gate_started":
        // Not in `stages`: a build that ends before its tests do did not get that far.
        stage = "testing";
        lines.push({ at: String(event.at ?? ""), stage, said: "Started the tests" });
        break;
      case "gate":
        if (summary.startsWith("Commit gate")) {
          // It also counts files left over, but those are nearly always n-dx's own notes and it does not say which.
          if ((countOf(event, "commits") ?? 0) > 0) say(event, "saving", "Saved the change");
          else if (changed) say(event, stage, "The work was not saved");
        } else if (event.ok !== true) {
          say(event, "testing", "The tests did not pass");
        } else if (countOf(event, "checks") === 0 || summary.endsWith("guards skipped")) {
          // An older record says that these passed.
          sayNotTested(event, "Some checks were skipped");
        } else {
          say(event, "testing", (countOf(event, "skipped") ?? 0) > 0 ? "Some checks were skipped" : "The tests passed");
        }
        break;
      case "review_started":
        if (summary.startsWith("Quick review fix")) {
          say(event, "fixing", summary.endsWith("repairing its fix") ? "Trying the fix again" : "Fixing what the reviewers found");
        } else if (summary.startsWith("Fix round")) {
          say(event, "fixing", "Fixing what the second opinion found");
        } else if (summary.startsWith("Pair review")) {
          secondOpinion = "reading";
          say(event, "second opinion", "Another assistant started reading everything");
        } else {
          say(event, "reviewing", "Started reading the whole change");
        }
        break;
      case "review_report":
        if (summary.startsWith("Fix round")) break;
        if (secondOpinion) secondOpinion = summary.includes("did not complete") ? "failed" : "finished";
        say(event, secondOpinion ? "second opinion" : "reviewing", reportSaid(event, summary));
        break;
      case "run_finished":
        lines.push({ at: String(event.at ?? ""), stage, said: event.ok === true ? "Finished" : "Stopped before it finished" });
        break;
    }
  }
  return {
    stages,
    ...(stages.size > 0 || stage === "testing" ? { stage } : {}),
    lines: lines.slice(-LOG_LINES_SENT).map((l) => `${clockOf(l.at)}${l.stage}: ${l.said}`),
    ...(workedAt ? { workedAt } : {}),
    ...(secondOpinion ? { secondOpinion } : {}),
  };
}

/** The furthest stage reached, in the order the pages show them. */
export function furthest(stages: ReadonlySet<Stage>): Stage | undefined {
  return [...STAGES].reverse().find((s) => stages.has(s));
}

function reportSaid(event: Event, summary: string): string {
  if (event.ok === true) return "Finished reading";
  return summary.includes("did not complete") ? "The review did not finish" : "Found problems that still need work";
}

function countOf(event: Event, name: string): number | undefined {
  const value = (event.counts as Record<string, unknown> | undefined)?.[name];
  return typeof value === "number" ? value : undefined;
}

function isOutside(path: unknown, root: string | null): boolean {
  if (typeof path !== "string" || root === null || !isAbsolute(path)) return false;
  return !path.startsWith(root) || !/[\\/]/.test(path.charAt(root.length));
}

function plural(n: number, one: string): string {
  return n === 1 ? `one ${one}` : `${n} ${one}s`;
}

/** The time of day on this computer, which is where the pages are read. */
function clockOf(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return `${[at.getHours(), at.getMinutes(), at.getSeconds()].map((n) => String(n).padStart(2, "0")).join(":")} `;
}
